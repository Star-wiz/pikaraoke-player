"""Local video word games. Game data never goes into the song queue."""
import hashlib
import json
import os
import sqlite3
from contextlib import closing
from pathlib import Path

from flask import Blueprint, abort, jsonify, render_template, request, send_file

from pikaraoke.lib.current_app import get_karaoke_instance, get_site_name, is_admin
from pikaraoke.lib.get_platform import get_data_directory

games_bp = Blueprint("games", __name__, url_prefix="/games")


@games_bp.before_request
def require_host():
    if not is_admin():
        abort(403)
    if request.method in ("POST", "DELETE"):
        if not request.is_json or request.headers.get("Sec-Fetch-Site") == "cross-site":
            abort(403)
        if not request.content_length or request.content_length > 131072:
            abort(413)


def tracks():
    """Resolve opaque IDs strictly against indexed videos inside the library."""
    k = get_karaoke_instance()
    root = Path(k.download_path).resolve()
    for name in tuple(k.song_manager.songs):
        path = Path(name)
        if path.suffix.lower() not in {".mp4", ".webm", ".mkv", ".mov", ".m4v"}:
            continue
        try:
            relative = path.relative_to(root).as_posix()
        except ValueError:
            continue
        yield hashlib.sha256(relative.encode()).hexdigest(), relative, path


@games_bp.get("")
def games():
    return render_template("games.html", title="Угадай слово", site_title=get_site_name(),
                           admin=True, tracks=sorted([(key, name) for key, name, _ in tracks()],
                                                    key=lambda x: x[1].casefold()))


@games_bp.get("/video/<key>")
def video(key):
    root = Path(get_karaoke_instance().download_path).resolve()
    for current, _, path in tracks():
        if current == key:
            real = path.resolve()
            if real.is_relative_to(root) and real.is_file() and real.suffix.lower() == path.suffix.lower():
                response = send_file(real, conditional=True)
                response.headers["Cache-Control"] = "private, no-store"
                response.headers["X-Content-Type-Options"] = "nosniff"
                return response
    abort(404)


def checked_game(data, available):
    """Validate the full game before writing any changes."""
    def valid(condition):
        if not condition:
            abort(400)

    def number(n):
        return type(n) in (int, float) and 0 <= n <= 86400

    valid(isinstance(data, dict))
    name, levels, ident = data.get("name"), data.get("levels"), data.get("id")
    valid(ident is None or (type(ident) is int and 0 < ident < 2**63))
    valid(isinstance(name, str) and 0 < len(name.strip()) <= 80)
    valid(isinstance(levels, list) and 1 <= len(levels) <= 100)
    clean = []
    for level in levels:
        valid(isinstance(level, dict))
        track = level.get("track")
        valid(isinstance(track, str) and track in available)
        times = {k: level.get(k) for k in ("start", "hide", "until", "end", "delay")}
        valid(all(number(t) for t in times.values()))
        valid(times["start"] <= times["hide"] < times["until"] <= times["end"])
        valid(times["delay"] <= 10)
        valid(level.get("style") in ("blur", "block") and type(level.get("follow")) is bool)
        box = level.get("box")
        valid(isinstance(box, list) and len(box) == 4 and all(number(v) for v in box))
        x, y, w, h = box
        valid(min(w, h) >= .005 and x + w <= 1.000001 and y + h <= 1.000001)
        if "removeAt" in level:
            at = level["removeAt"]
            valid(number(at) and times["hide"] < at <= times["end"])
            times["removeAt"] = at
        clean.append(dict(times, track=track, box=box, style=level["style"], follow=level["follow"]))
    return ident, name.strip(), clean


@games_bp.route("/saved", methods=["GET", "POST", "DELETE"])
def saved():
    with closing(sqlite3.connect(os.path.join(get_data_directory(), "word-games.db"))) as db, db:
        db.execute("CREATE TABLE IF NOT EXISTS games(id INTEGER PRIMARY KEY AUTOINCREMENT,"
                   " name TEXT NOT NULL, levels TEXT NOT NULL)")
        if request.method == "GET":
            return jsonify([dict(id=i, name=n, levels=json.loads(l)) for i, n, l in
                            db.execute("SELECT id,name,levels FROM games ORDER BY id DESC")])
        data = request.get_json()
        if request.method == "DELETE":
            ident = data.get("id") if isinstance(data, dict) else None
            if type(ident) is not int or not 0 < ident < 2**63:
                abort(400)
            if not db.execute("DELETE FROM games WHERE id=?", (ident,)).rowcount:
                abort(404)
            return jsonify(ok=True)
        ident, name, levels = checked_game(data, {key for key, _, _ in tracks()})
        payload = json.dumps(levels)
        if ident is None:
            ident = db.execute("INSERT INTO games(name,levels) VALUES(?,?)", (name, payload)).lastrowid
        elif not db.execute("UPDATE games SET name=?,levels=? WHERE id=?", (name, payload, ident)).rowcount:
            abort(404)
        return jsonify(id=ident)

"""Local video word games. Game data never goes into the song queue."""
import hashlib
import json
import os
import sqlite3
from contextlib import closing, contextmanager
from pathlib import Path

from flask import Blueprint, abort, jsonify, render_template, request, send_file

from pikaraoke.lib.current_app import get_karaoke_instance, get_site_name, is_admin
from pikaraoke.lib.get_platform import get_data_directory

games_bp = Blueprint("games", __name__, url_prefix="/games")


@games_bp.before_request
def require_host():
    if not is_admin():
        abort(403)
    if request.method in ("POST", "PUT", "DELETE"):
        if not request.is_json or request.headers.get("Sec-Fetch-Site") == "cross-site":
            abort(403)
        if not request.content_length or request.content_length > 131072:
            abort(413)


def game_track(name, root):
    """Build the same opaque video key for a browse row and the game library."""
    path = Path(os.path.abspath(name))
    if path.suffix.lower() not in {".mp4", ".webm", ".mkv", ".mov", ".m4v"}:
        return None
    try:
        relative = path.relative_to(root).as_posix()
    except ValueError:
        return None
    return hashlib.sha256(relative.encode()).hexdigest(), relative, path


def tracks():
    """Resolve opaque IDs strictly against indexed videos inside the library."""
    k = get_karaoke_instance()
    root = Path(k.download_path).resolve()
    for name in tuple(k.song_manager.songs):
        entry = game_track(name, root)
        if entry:
            yield entry


@games_bp.get("")
def games():
    return render_template("games.html", title="Угадай слово", site_title=get_site_name(), admin=True)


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


@contextmanager
def collection():
    """Import the 2.2 levels exactly once, leaving the original table intact."""
    path = os.path.join(get_data_directory(), "word-games.db")
    with closing(sqlite3.connect(path)) as db, db:
        db.execute("BEGIN IMMEDIATE")
        db.execute("CREATE TABLE IF NOT EXISTS episodes("
                   "id INTEGER PRIMARY KEY AUTOINCREMENT, data TEXT NOT NULL)")
        if db.execute("PRAGMA user_version").fetchone()[0] == 0:
            if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='games'").fetchone():
                for name, raw in db.execute("SELECT name,levels FROM games ORDER BY id"):
                    for level in json.loads(raw):
                        level.update(name=name, boxes=[level.pop("box")], at=level["hide"])
                        db.execute("INSERT INTO episodes(data) VALUES(?)", (json.dumps(level),))
            db.execute("PRAGMA user_version=1")
        yield db


def current(url):
    """Bind an edit to the exact song being played, never a client-supplied path."""
    pc = get_karaoke_instance().playback_controller
    if not url or pc.now_playing_url != url or not pc.now_playing_filename or not pc.is_playing:
        abort(409)
    filename = os.path.abspath(pc.now_playing_filename)
    for key, name, path in tracks():
        if path == Path(filename):
            return dict(track=key, name=Path(name).stem, duration=pc.now_playing_duration)
    abort(415)


@games_bp.post("/current")
def current_video():
    data = request.get_json()
    return jsonify(current(data.get("url") if isinstance(data, dict) else None))


def number(value):
    return type(value) in (int, float) and 0 <= value <= 86400


def checked_episode(data, song=None):
    """Keep only validated coordinates and time markers, never video bytes."""
    if not isinstance(data, dict):
        abort(400)
    if song is None:
        song = current(data.get("url"))
    duration = song.pop("duration")
    start, at, end = (data.get(k) for k in ("start", "at", "end"))
    if not all(map(number, (start, at, end))) or not start <= at < end:
        abort(400)
    if end - start < .2 - 1e-8 or (duration and end > duration + .1):
        abort(400)
    boxes = data.get("boxes")
    if not isinstance(boxes, list) or not 1 <= len(boxes) <= 16:
        abort(400)
    for box in boxes:
        if not isinstance(box, list) or len(box) != 4 or not all(map(number, box)):
            abort(400)
        x, y, w, h = box
        if min(w, h) < .005 or x + w > 1.000001 or y + h > 1.000001:
            abort(400)
    episode = dict(song, start=start, at=at, end=end, boxes=boxes)
    # Preserve the palette slots after deleting or reusing an earlier number.
    if "block_ids" in data:
        ids = data["block_ids"]
        if (not isinstance(ids, list) or len(ids) != len(boxes)
                or any(type(n) is not int or not 1 <= n <= 16 for n in ids)
                or len(set(ids)) != len(ids)):
            abort(400)
        episode["block_ids"] = ids
    # Older clients send boxes without timing. Keep their original tracking behaviour.
    if "windows" in data:
        windows = data["windows"]
        if not isinstance(windows, list) or len(windows) != len(boxes):
            abort(400)
        for window in windows:
            if not isinstance(window, list) or len(window) != 3 or not all(map(number, window)):
                abort(400)
            show, sample, stop = window
            if not start <= show <= sample < stop <= end or stop - show < .1 - 1e-8:
                abort(400)
        episode["windows"] = windows
        episode["at"] = windows[0][1]
    return episode


@games_bp.get("/markers")
def markers():
    """Return just the saved time spans of the current local video."""
    k = get_karaoke_instance()
    pc = k.playback_controller
    if not pc.now_playing_url or not pc.now_playing_filename:
        return jsonify([])
    try:
        name = Path(os.path.abspath(pc.now_playing_filename)).relative_to(
            Path(k.download_path).resolve()
        ).as_posix()
    except ValueError:
        return jsonify([])
    key = hashlib.sha256(name.encode()).hexdigest()
    spans = []
    with collection() as db:
        for ident, raw in db.execute("SELECT id,data FROM episodes ORDER BY id"):
            item = json.loads(raw)
            if item["track"] == key:
                spans.append([ident, item["start"], item["end"]])
    return jsonify(spans)


def notify_changed():
    socket = getattr(get_karaoke_instance(), "socketio", None)
    if socket:
        socket.emit("pk_episodes_changed")


def library_song(track):
    for key, name, path in tracks():
        if key == track and path.is_file() and path.resolve().is_relative_to(
            Path(get_karaoke_instance().download_path).resolve()
        ):
            break
    else:
        abort(404)
    from pikaraoke.lib.ffmpeg import get_media_duration

    duration = get_media_duration(str(path))
    return dict(track=key, name=Path(name).stem, duration=None if duration is None else duration + .5)


@games_bp.put("/episodes/<int:ident>")
def edit_episode(ident):
    """Update the selected card without trusting client paths or the current queue."""
    if not 0 < ident < 2**63:
        abort(404)
    data = request.get_json()
    if not isinstance(data, dict) or type(data.get("revision")) is not int:
        abort(400)
    with collection() as db:
        row = db.execute("SELECT data FROM episodes WHERE id=?", (ident,)).fetchone()
    if not row:
        abort(404)
    old = json.loads(row[0])
    if data["revision"] != old.get("revision", 0):
        abort(409)
    song = library_song(old["track"])
    updated = checked_episode(data, song)
    updated["revision"] = data["revision"] + 1
    if "delay" in old:
        updated["delay"] = old["delay"]
    with collection() as db:
        if not db.execute("UPDATE episodes SET data=? WHERE id=? AND data=?",
                          (json.dumps(updated), ident, row[0])).rowcount:
            abort(409)
    notify_changed()
    return jsonify(id=ident)


@games_bp.route("/episodes", methods=["GET", "POST", "DELETE"])
def episodes():
    if request.method == "GET":
        available = {key: Path(name).stem for key, name, _ in tracks()}
        with collection() as db:
            items = []
            for ident, raw in db.execute("SELECT id,data FROM episodes ORDER BY id DESC"):
                item = json.loads(raw)
                item.update(id=ident, available=item["track"] in available)
                item["name"] = available.get(item["track"], item["name"])
                items.append(item)
        return jsonify(items)
    data = request.get_json()
    if request.method == "POST":
        if isinstance(data, dict) and "library_track" in data:
            item = checked_episode(data, library_song(data["library_track"]))
        else:
            item = checked_episode(data)
        with collection() as db:
            ident = db.execute("INSERT INTO episodes(data) VALUES(?)", (json.dumps(item),)).lastrowid
        notify_changed()
        return jsonify(id=ident), 201
    ident = data.get("id") if isinstance(data, dict) else None
    if type(ident) is not int or not 0 < ident < 2**63:
        abort(400)
    with collection() as db:
        if not db.execute("DELETE FROM episodes WHERE id=?", (ident,)).rowcount:
            abort(404)
    notify_changed()
    return jsonify(ok=True)

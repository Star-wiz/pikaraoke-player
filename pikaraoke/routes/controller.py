"""Playback control routes for skip, pause, volume, and transpose."""

import math
import os

import flask_babel
from flask import redirect, request, url_for
from flask_smorest import Blueprint

from pikaraoke.lib.current_app import broadcast_event, get_karaoke_instance, is_admin

_ = flask_babel.gettext


controller_bp = Blueprint("controller", __name__)


@controller_bp.route("/skip", methods=["POST"])
def skip():
    """Skip the currently playing song."""
    k = get_karaoke_instance()
    broadcast_event("skip", "user command")
    k.playback_controller.skip()
    return redirect(url_for("home.home"))


@controller_bp.route("/pause", methods=["POST"])
def pause():
    """Toggle pause/resume playback."""
    k = get_karaoke_instance()
    if k.playback_controller.is_paused:
        broadcast_event("play")
    else:
        broadcast_event("pause")
    k.playback_controller.pause()
    return redirect(url_for("home.home"))


@controller_bp.route("/transpose/<semitones>", methods=["POST"])
def transpose(semitones):
    """Transpose (pitch shift) the current song."""
    k = get_karaoke_instance()
    broadcast_event("skip", "transpose current")
    k.transpose_current(int(semitones))
    return redirect(url_for("home.home"))


@controller_bp.route("/restart", methods=["POST"])
def restart():
    """Restart the current song from the beginning."""
    k = get_karaoke_instance()
    broadcast_event("restart")
    k.restart()
    return redirect(url_for("home.home"))


@controller_bp.route("/volume/<volume>", methods=["POST"])
def volume(volume):
    """Set the playback volume."""
    k = get_karaoke_instance()
    broadcast_event("volume", volume)
    k.volume_change(float(volume))
    return redirect(url_for("home.home"))


@controller_bp.route("/vol_up", methods=["POST"])
def vol_up():
    """Increase volume by 10%."""
    k = get_karaoke_instance()
    broadcast_event("volume", "up")
    k.vol_up()
    return redirect(url_for("home.home"))


@controller_bp.route("/vol_down", methods=["POST"])
def vol_down():
    """Decrease volume by 10%."""
    k = get_karaoke_instance()
    broadcast_event("volume", "down")
    k.vol_down()
    return redirect(url_for("home.home"))


@controller_bp.route("/pk_seek", methods=["POST"])
def pk_seek():
    """Seek within the current performance, with the same admin gate as the panel."""
    if not is_admin():
        return "", 403
    if not request.is_json or request.content_length is None or request.content_length > 4096:
        return "", 400
    body = request.get_json(silent=True)
    if not isinstance(body, dict):
        return "", 400
    pc = get_karaoke_instance().playback_controller
    url = pc.now_playing_url
    if not url or body.get("url") != url:
        return "", 409
    if set(body) == {"url", "delta"} and body["delta"] in (-10, 10):
        cmd = {"delta": body["delta"]}
    elif set(body) == {"url", "at"}:
        t = body["at"]
        if type(t) not in (int, float) or not 0 <= t <= 86400 or not math.isfinite(t):
            return "", 400
        cmd = {"at": t}
    else:
        return "", 400
    broadcast_event("pk_seek", {"url": url, **cmd})
    return "", 204


@controller_bp.route("/pk_transport", methods=["POST"])
def pk_transport():
    """Handle a single command scoped to the exact stream shown to the user."""
    if not is_admin():
        return "", 403
    if not request.is_json or not request.content_length or request.content_length > 4096:
        return "", 400
    data = request.get_json(silent=True)
    if not isinstance(data, dict) or set(data) != {"url", "action"}:
        return "", 400
    action = data["action"]
    if action not in ("previous", "next", "pause", "play"):
        return "", 400
    k = get_karaoke_instance()
    pc = k.playback_controller
    with k._playback_lock:
        if (not pc.is_playing or not pc.now_playing_url or pc.now_playing_url != data["url"]
                or pc.pk_closing or pc.pk_ready != pc.now_playing_url):
            return "", 409
        if action in ("play", "pause"):
            if pc.is_paused != (action == "pause"):
                broadcast_event(action)
                pc.pause()
            return "", 204
        queue = k.queue_manager.queue
        if action == "next" and not queue:
            return "", 412
        if action == "previous":
            while pc.pk_back and not os.path.isfile(pc.pk_back[-1]["file"]):
                pc.pk_back.pop()
            if not pc.pk_back:
                k.update_now_playing_socket()
                return "", 412
            # Preserve the interrupted performance and every pending request.
            # Next after Back returns to the interrupted song, keeping singer/key.
            queue[:0] = [pc.pk_back.pop(), pc.pk_item()]
            pc.pk_returning = True
        broadcast_event("skip", "user command")
        pc.skip(log_action=False)
        if action == "previous":
            k.events.emit("queue_update")
    return "", 204

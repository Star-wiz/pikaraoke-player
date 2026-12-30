"""Regression tests for the player controls and navigation history."""
from threading import Lock
from types import SimpleNamespace
from unittest.mock import Mock

import pytest
from flask import Flask
from flask_babel import Babel

from pikaraoke.lib.admin_auth import AdminAuth
from pikaraoke.lib.events import EventSystem
from pikaraoke.lib.playback_controller import PlaybackController
from pikaraoke.lib.preference_manager import PreferenceManager
from pikaraoke.routes import controller


@pytest.fixture
def player(tmp_path, monkeypatch):
    prefs = PreferenceManager(str(tmp_path / "config.ini"))
    events = EventSystem()
    pc = PlaybackController(prefs, events, str)
    pc.now_playing = "B"
    pc.now_playing_user = "Singer"
    pc.now_playing_transpose = -2
    pc.now_playing_filename = str(tmp_path / "B.mp4")
    pc.now_playing_url = pc.pk_ready = "/stream/2.m3u8"
    pc.is_playing, pc.is_paused = True, False
    app = Flask(__name__)
    Babel(app)
    app.secret_key = "test"
    queue = []
    app.config["ADMIN_AUTH"] = AdminAuth(prefs)
    app.config["KARAOKE_INSTANCE"] = SimpleNamespace(
        playback_controller=pc, _playback_lock=Lock(),
        queue_manager=SimpleNamespace(queue=queue), events=events,
        update_now_playing_socket=lambda: None,
    )
    app.register_blueprint(controller.controller_bp)
    emit = Mock()
    monkeypatch.setattr(controller, "broadcast_event", emit)
    monkeypatch.setattr("pikaraoke.lib.playback_controller.delete_tmp_dir", lambda: None)
    monkeypatch.setattr(pc.stream_manager, "kill_ffmpeg", lambda: None)
    return app.test_client(), pc, queue, emit


@pytest.mark.parametrize("body", [{"delta": 10}, {"delta": -10}, {"at": 0}, {"at": 36.5}])
def test_seek_for_active_song(player, body):
    client, pc, _, emit = player
    data = dict(body, url=pc.now_playing_url)
    assert client.post("/pk_seek", json=data).status_code == 204
    emit.assert_called_once_with("pk_seek", data)


@pytest.mark.parametrize("body", [{"at": -1}, {"at": True}, {"delta": 0}, {"at": 1, "delta": 10}])
def test_reject_invalid_seek(player, body):
    client, pc, _, emit = player
    assert client.post("/pk_seek", json=dict(body, url=pc.now_playing_url)).status_code == 400
    emit.assert_not_called()


@pytest.mark.parametrize("path", ["/pk_seek", "/pk_transport"])
def test_stale_track_and_guest_cannot_control_player(player, path):
    client, pc, _, emit = player
    assert client.post(path, json=dict(url="old", action="next")).status_code == 409
    client.application.config["ADMIN_AUTH"].set_password("test-only")
    assert client.post(path, json=dict(url=pc.now_playing_url, action="next")).status_code == 403
    emit.assert_not_called()


def test_back_preserves_interrupted_song_and_remaining_order(player, tmp_path):
    client, pc, queue, _ = player
    old = tmp_path / "A.mp4"
    old.touch()
    previous = dict(pc.pk_item(), title="A", file=str(old), user="Previous")
    current = pc.pk_item()
    future = dict(current, title="C", file="C.mp4")
    pc.pk_back.append(previous)
    queue.append(future)
    assert client.post("/pk_transport", json=dict(url=pc.now_playing_url, action="previous")).status_code == 204
    assert queue == [previous, current, future]
    assert not pc.pk_back and not pc.is_playing


@pytest.mark.parametrize("action", ["next", "previous"])
def test_boundary_does_not_end_current_song(player, action):
    client, pc, _, emit = player
    assert client.post("/pk_transport", json=dict(url=pc.now_playing_url, action=action)).status_code == 412
    assert pc.is_playing
    emit.assert_not_called()


def test_pause_only_once(player):
    client, pc, _, emit = player
    for _ in range(2):
        assert client.post("/pk_transport", json=dict(url=pc.now_playing_url, action="pause")).status_code == 204
    assert pc.is_paused
    emit.assert_called_once_with("pause")

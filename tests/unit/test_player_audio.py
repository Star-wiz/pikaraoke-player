"""Regression tests for single-output karaoke and preview ownership."""

from unittest.mock import Mock

import pytest
from flask import Flask
from flask_socketio import SocketIO

from pikaraoke.routes import socket_events


@pytest.fixture
def screens(monkeypatch):
    app = Flask(__name__)
    io = SocketIO(app, async_mode="threading")
    karaoke = Mock()
    pc = karaoke.playback_controller
    pc.now_playing_url = "/stream/song"
    pc.is_paused = True
    karaoke.get_now_playing.return_value = {"is_paused": True, "now_playing_position": 12}
    monkeypatch.setattr(socket_events, "get_karaoke_instance", lambda: karaoke)
    monkeypatch.setattr(socket_events, "is_admin", lambda: True)
    monkeypatch.setattr(socket_events, "master_splash_id", None)
    monkeypatch.setattr(socket_events, "splash_connections", {})
    socket_events.setup_socket_events(io)
    return pc, [io.test_client(app) for _ in range(3)]


def events(client):
    return {item["name"]: item["args"] for item in client.get_received()}


def test_reconnect_and_handover_keep_pause(screens):
    pc, (a, b, c) = screens
    for client, role in [(a, "master"), (a, "master"), (b, "slave"), (c, "slave")]:
        client.emit("register_splash")
        data = events(client)
        assert data["splash_role"] == [role]
        assert data["now_playing"][0]["is_paused"]
    b.emit("end_song", "complete")
    pc.end_song.assert_not_called()
    a.disconnect()
    state = events(b)
    assert state["splash_role"] == ["master"]
    assert state["now_playing"][0]["now_playing_position"] == 12
    assert "splash_role" not in events(c)
    b.emit("end_song", "complete")
    pc.end_song.assert_called_once_with("complete")


def test_only_one_preview_and_disconnect_releases_it(screens):
    pc, (screen, editor, game) = screens
    screen.emit("register_splash")
    pc.is_paused = False
    assert editor.emit("pk_preview", True, callback=True) is False
    pc.is_paused = True
    assert editor.emit("pk_preview", True, callback=True)
    assert game.emit("pk_preview", True, callback=True)
    assert "pk_yield" in events(editor)
    assert events(screen)["pk_preview_active"] == [True]
    editor.emit("pk_preview", False)
    assert "pk_preview_active" not in events(screen)
    game.disconnect()
    assert events(screen)["pk_preview_active"] == [False]

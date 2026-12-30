"""Exercise the episode API against a temporary library and database."""

import json
import sqlite3
from types import SimpleNamespace

import pytest
from flask import Flask

from pikaraoke.routes import games

URL = "/games/episodes"


@pytest.fixture
def episode(tmp_path, monkeypatch):
    clip = tmp_path / "clip.mp4"
    clip.write_bytes(b"0123456789")
    app = Flask(__name__)
    app.register_blueprint(games.games_bp)
    pc = SimpleNamespace(now_playing_url="/stream/test", is_playing=True,
                         now_playing_filename=str(clip), now_playing_duration=60)
    app.config["KARAOKE_INSTANCE"] = SimpleNamespace(
        download_path=str(tmp_path), song_manager=SimpleNamespace(songs=[str(clip)]),
        playback_controller=pc,
    )
    monkeypatch.setattr(games, "is_admin", lambda: True)
    monkeypatch.setattr(games, "get_data_directory", lambda: str(tmp_path))
    return app.test_client(), dict(url=pc.now_playing_url, start=7, at=9, end=14,
                                   boxes=[[.1, .7, .2, .1], [.6, .7, .2, .1]])


def test_single_collection(episode):
    client, data = episode
    info = client.post("/games/current", json={"url": data["url"]}).json
    first = client.post(URL, json=data)
    second = client.post(URL, json=dict(data, end=15))
    assert first.status_code == second.status_code == 201
    recent, original = client.get(URL).json
    assert original["boxes"] == data["boxes"] and original["track"] == info["track"]
    assert original["name"] == "clip" and "url" not in original and "levels" not in original
    assert recent["end"] == 15
    assert client.delete(URL, json=first.json).status_code == 200
    assert client.get(URL).json == [recent]
    assert client.delete(URL, json=first.json).status_code == 404


def test_old_levels_import_once(episode, tmp_path):
    client, data = episode
    track = client.post("/games/current", json=data).json["track"]
    level = dict(track=track, start=0, hide=1, until=3, end=5, box=data["boxes"][0])
    with sqlite3.connect(tmp_path / "word-games.db") as db:
        db.execute("CREATE TABLE games(id INTEGER PRIMARY KEY, name TEXT, levels TEXT)")
        db.execute("INSERT INTO games(name,levels) VALUES(?,?)", ("Old", json.dumps([level, level])))
    items = client.get(URL).json
    assert len(items) == 2 and items[0]["at"] == 1
    client.delete(URL, json={"id": items[0]["id"]})
    assert len(client.get(URL).json) == 1


@pytest.mark.parametrize("patch", [
    dict(start=10), dict(end=9), dict(start=-1), dict(end=61), dict(at=16),
    dict(boxes=[]), dict(boxes=[[.95, .2, .4, .2]]), dict(boxes=[[0, 0, 0, 0]]),
    dict(boxes=[[0, 0, .2, .2]] * 17), dict(end=float("nan")), dict(start=False),
])
def test_invalid_selection(episode, patch):
    client, data = episode
    assert client.post(URL, json=dict(data, **patch)).status_code == 400
    assert not client.get(URL).json


def test_range_and_access(episode, monkeypatch):
    client, data = episode
    url = "/games/video/" + client.post("/games/current", json=data).json["track"]
    response = client.get(url, headers={"Range": "bytes=3-5"})
    assert response.status_code == 206 and response.data == b"345"
    assert client.get("/games/video/unknown").status_code == 404
    assert client.post(URL, json=dict(data, url="/stream/old")).status_code == 409
    assert client.post(URL, json=data, headers={"Sec-Fetch-Site": "cross-site"}).status_code == 403
    monkeypatch.setattr(games, "is_admin", lambda: False)
    for endpoint in ["/games", URL, url]:
        assert client.get(endpoint).status_code == 403


def test_independent_mask_times(episode):
    client, data = episode
    data["windows"] = [[7, 7.4, 9], [11.2, 12, 14]]
    assert client.post(URL, json=data).status_code == 201
    saved = client.get(URL).json[0]
    assert saved["windows"] == data["windows"]
    assert saved["at"] == 7.4
    assert saved["boxes"] == data["boxes"]


@pytest.mark.parametrize("bad", [
    None, [], [[8, 8, 10]], [[6, 7, 9], [10, 10, 12]],
    [[7, 7, 9], [11, 12, 15]], [[7, 7, 9], [11, 12, 12]],
    [[7, 7, 9], [10, 10, 10.05]], [[7, 7, 9], [10, 10, float('nan')]],
    [[7, 7, 9], [10, 9, 12]], [[7, 7, 9], [10, 12]],
])
def test_invalid_mask_windows(episode, bad):
    client, data = episode
    assert client.post(URL, json=dict(data, windows=bad)).status_code == 400
    assert client.get(URL).json == []


def test_markers_follow_current_track_and_deletion(episode):
    client, data = episode
    one = client.post(URL, json=data).json
    two = client.post(URL, json=dict(data, start=8, end=16)).json
    spans = client.get("/games/markers").json
    assert spans == [[one["id"], 7, 14], [two["id"], 8, 16]]
    client.delete(URL, json=one)
    assert client.get("/games/markers").json == spans[1:]
    pc = client.application.config["KARAOKE_INSTANCE"].playback_controller
    pc.now_playing_filename = pc.now_playing_filename.replace("clip.mp4", "other.mp4")
    assert client.get("/games/markers").json == []


def test_block_ids_preserve_colors_after_deleting_a_box(episode):
    client, data = episode
    saved = dict(data, block_ids=[3, 1], windows=[[7, 9, 10], [9, 10, 14]])
    assert client.post(URL, json=saved).status_code == 201
    assert client.get(URL).json[0]["block_ids"] == [3, 1]
    for ids in ([1], [1, 1], [0, 1], [17, 2], [True, 2], [[], 2], "12"):
        assert client.post(URL, json=dict(saved, block_ids=ids)).status_code == 400


def test_edit_saved_card_without_playing_song(episode, monkeypatch):
    client, data = episode
    ident = client.post(URL, json=data).json["id"]
    pc = client.application.config["KARAOKE_INSTANCE"].playback_controller
    pc.now_playing_filename = pc.now_playing_url = None
    pc.is_playing = False
    monkeypatch.setattr("pikaraoke.lib.ffmpeg.get_media_duration", lambda path: 60)
    endpoint = f"{URL}/{ident}"
    edit = dict(data, start=4, revision=0, windows=[[4, 5, 7], [6, 8, 10]], block_ids=[4, 2])
    original = client.get(URL).json[0]
    assert client.put(endpoint, json=dict(edit, boxes=[])).status_code == 400
    assert client.put(endpoint, json=dict(edit, end=62)).status_code == 400
    assert client.put(endpoint, json=edit, headers={"Sec-Fetch-Site": "cross-site"}).status_code == 403
    assert client.get(URL).json == [original]
    assert client.put(endpoint, json=dict(edit, track="unrelated")).status_code == 200
    card, = client.get(URL).json
    assert card["id"] == ident and card["track"] == original["track"]
    assert card["start"] == 4 and card["revision"] == 1 and card["block_ids"] == [4, 2]
    assert client.put(endpoint, json=edit).status_code == 409
    assert client.get(URL).json == [card]
    client.delete(URL, json={"id": ident})
    assert client.put(endpoint, json=edit).status_code == 404


def test_create_from_library_without_playback(episode, monkeypatch, tmp_path):
    client, data = episode
    k = client.application.config["KARAOKE_INSTANCE"]
    pc = k.playback_controller
    pc.now_playing_filename = pc.now_playing_url = None
    pc.is_playing = False
    monkeypatch.setattr("pikaraoke.lib.ffmpeg.get_media_duration", lambda path: 60)
    track = games.game_track(str(tmp_path / "clip.mp4"), tmp_path)[0]
    del data["url"]
    assert client.post(URL, json=dict(data, library_track="/tmp/other.mp4")).status_code == 404
    assert client.post(URL, json=dict(data, library_track=track, end=70)).status_code == 400
    assert client.post(URL, json=dict(data, library_track=track)).status_code == 201
    card, = client.get(URL).json
    assert card["track"] == track and card["name"] == "clip"
    assert not pc.is_playing and pc.now_playing_url is None
    k.song_manager.songs.clear()
    assert client.post(URL, json=dict(data, library_track=track)).status_code == 404

"""Game persistence, timing, access and video ranges."""
from types import SimpleNamespace

import pytest
from flask import Flask

from pikaraoke.routes import games


@pytest.fixture
def game(tmp_path, monkeypatch):
    clip = tmp_path / "clip.mp4"
    clip.write_bytes(b"0123456789")
    app = Flask(__name__)
    app.register_blueprint(games.games_bp)
    app.config["KARAOKE_INSTANCE"] = SimpleNamespace(
        download_path=str(tmp_path), song_manager=SimpleNamespace(songs=[str(clip)])
    )
    monkeypatch.setattr(games, "is_admin", lambda: True)
    monkeypatch.setattr(games, "get_data_directory", lambda: str(tmp_path))
    with app.app_context():
        key = next(games.tracks())[0]
    level = dict(track=key, start=1, hide=2, until=3, end=6, delay=2,
                 box=[.1, .7, .2, .1], style="blur", follow=True)
    return app.test_client(), dict(name="Слова", levels=[level])


def test_game_lifecycle(game):
    client, data = game
    url = "/games/saved"
    data["id"] = client.post(url, json=data).json["id"]
    assert client.get(url).json == [data]
    data["levels"].append(dict(data["levels"][0], style="block", removeAt=3.1))
    assert client.post(url, json=data).status_code == 200
    assert client.get(url).json == [data]
    assert client.delete(url, json={"id": data["id"]}).status_code == 200
    assert not client.get(url).json


@pytest.mark.parametrize("patch", [
    dict(track="../secret.mp4"), dict(hide=4), dict(until=7), dict(start=-1), dict(removeAt=1), dict(removeAt=7),
    dict(delay=20), dict(box=[.95, .2, .4, .2]), dict(box=[0, 0, 0, 0]),
    dict(style="script"), dict(follow="yes"), dict(end=float("nan")),
])
def test_bad_levels_are_rejected(game, patch):
    client, data = game
    data["levels"][0].update(patch)
    assert client.post("/games/saved", json=data).status_code == 400
    assert not client.get("/games/saved").json


def test_range_and_access(game, monkeypatch):
    client, data = game
    url = "/games/video/" + data["levels"][0]["track"]
    response = client.get(url, headers={"Range": "bytes=3-5"})
    assert response.status_code == 206 and response.data == b"345"
    assert client.get("/games/video/unknown").status_code == 404
    assert client.post("/games/saved", json=data, headers={"Sec-Fetch-Site": "cross-site"}).status_code == 403
    monkeypatch.setattr(games, "is_admin", lambda: False)
    for endpoint in ["/games", "/games/saved", url]:
        assert client.get(endpoint).status_code == 403

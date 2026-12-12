"""The holo screen: captions leak no typed text or query strings, and frames are
only captured for screen tools while somebody is looking. Nothing is captured
for real: the grabber is a fake."""
import asyncio

import holo


def test_site_drops_query_and_fragment():
    assert holo.site("https://example.com/a/b?token=abc#x") == "example.com/a/b"
    assert holo.site("file:///C:/secret.txt") == ""


def test_typing_and_commands_are_never_quoted():
    typed = holo.describe("mcp__windows__Type", {"text": "hunter2", "loc": [1, 2]})
    run = holo.describe("Bash", {"command": "echo hunter2"})
    assert "hunter2" not in str(typed) + str(run)
    assert typed["screen"] and not run["screen"]


def test_click_location_and_file_name_only():
    assert holo.describe("mcp__windows__Click", {"loc": [10, 20]})["loc"] == [10, 20]
    assert holo.describe("Edit", {"file_path": r"C:\a\b\server.py"})["where"] == "server.py"
    assert holo.describe("mcp__claude-in-chrome__navigate",
                         {"url": "youtube.com/watch?v=1"})["verb"] == "Watching"
    assert holo.describe("SomethingElse", {}) is None


async def _play(name, inp, watching):
    sent, grabs = [], []

    async def emit(msg):
        sent.append(msg)

    def grab(hint):
        grabs.append(1)
        return {"png": "x", "cursor": [0, 0], "screen": [0, 0, 100, 100]}

    p = holo.Projector(emit, lambda: watching, grab)
    holo.LINGER_SECONDS, before = 0.05, holo.LINGER_SECONDS
    try:
        await p.tool(name, inp)
        await asyncio.sleep(0.1)
        p.finish()
        await p._task
    finally:
        holo.LINGER_SECONDS = before
    return sent, grabs


def test_never_shows_jarvis_itself():
    windows = [(1, "JARVIS - Google Chrome"), (2, "Notes - Notepad"), (3, "Docs - Google Chrome")]
    assert holo.pick_window(windows) == 2
    assert holo.pick_window(windows, "chrome") == 3
    assert holo.pick_window(windows, "Notepad") == 2
    assert holo.pick_window(windows[:1]) is None
    assert holo.pick_window(windows[:2], "chrome") is None


def test_frames_only_for_screen_tools_with_someone_watching():
    sent, grabs = asyncio.run(_play("mcp__windows__Snapshot", {}, True))
    assert grabs and any(m["type"] == "holo_frame" for m in sent)
    assert sent[-1] == {"type": "holo", "on": False}
    assert not asyncio.run(_play("Read", {"file_path": "a.py"}, True))[1]
    assert not asyncio.run(_play("mcp__windows__Snapshot", {}, False))[1]

import importlib
import sys
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).parent.parent))


class FakeBrain:
    """Stands in for brain.Brain: streams 'Echo: <text>.' in two deltas."""

    def __init__(self):
        self.ready = True
        self.failed = False
        self.turns = []

    async def stop(self):
        pass

    async def turn(self, text, origin="user", on_delta=None, on_tool=None):
        from brain import TurnResult
        self.turns.append((text, origin))
        out = f"Echo: {text}."
        if on_delta:
            on_delta(out[:5])
            on_delta(out[5:])
        return TurnResult(origin=origin, text=out, stop_reason="result", context_tokens=1234,
                          output_tokens=5, duration_sec=0.01, first_delta_sec=0.001)


@pytest.fixture
def client(monkeypatch, tmp_path):
    monkeypatch.setenv("JARVIS_DATA_DIR", str(tmp_path))
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-key-not-used")
    monkeypatch.setenv("FISH_API_KEY", "fish-test")
    import data_paths
    importlib.reload(data_paths)
    import run_store
    importlib.reload(run_store)
    import server
    importlib.reload(server)
    run_store.init_db()

    async def fake_synth(text):
        return b"MP3:" + text.encode()

    monkeypatch.setattr(server, "_synth_for_speech", fake_synth)
    # The clock stamp in front of every user turn would land in FakeBrain's
    # echo and in `turns`; these tests are about the words, so it is off here
    # and tested on its own (test_every_user_turn_carries_the_current_time).
    real_with_clock = server._with_clock
    monkeypatch.setattr(server, "_with_clock", lambda text: text)
    server._real_with_clock = real_with_clock
    server._last_greeting_time = time.time()          # suppress the greeting by default
    # The voice page's own Origin. /ws/voice refuses any other, because a
    # socket that reaches _handle_utterance speaks with origin="user".
    with TestClient(server.app,
                    headers={"Origin": "http://localhost:5173"}) as c:
        server.brain_instance = FakeBrain()
        yield c, server


def _drain_until(ws, predicate, limit=10):
    seen = []
    for _ in range(limit):
        msg = ws.receive_json()
        seen.append(msg)
        if predicate(msg):
            return seen
    raise AssertionError(f"never saw expected message; got {seen}")


def test_connect_sends_config_and_idle(client):
    c, server = client
    with c.websocket_connect("/ws/voice") as ws:
        assert ws.receive_json() == {"type": "config", "muteMicDuringSpeech": False}
        assert ws.receive_json() == {"type": "status", "state": "idle"}


def test_greeting_is_spoken_through_the_scheduler(client):
    c, server = client
    server._last_greeting_time = 0
    with c.websocket_connect("/ws/voice") as ws:
        seen = _drain_until(ws, lambda m: m["type"] == "audio")
        audio = seen[-1]
        assert audio["idx"] == 0 and audio["text"].startswith("Good ")
        assert audio["text"].endswith("sir.")


def test_transcript_streams_chunks_and_acks_return_to_idle(client):
    c, server = client
    with c.websocket_connect("/ws/voice") as ws:
        ws.receive_json(); ws.receive_json()
        ws.send_json({"type": "transcript", "text": "hello there", "isFinal": True})
        seen = _drain_until(ws, lambda m: m["type"] == "audio")
        assert {"type": "status", "state": "thinking"} in seen
        assert {"type": "status", "state": "speaking"} in seen
        audio = seen[-1]
        assert audio["text"] == "Echo: hello there." and audio["idx"] == 0
        ws.send_json({"type": "played", "utt": audio["utt"], "idx": audio["idx"]})
        seen = _drain_until(ws, lambda m: m == {"type": "status", "state": "idle"})
        assert server.brain_instance.turns == [("hello there", "user")]


def test_echo_of_jarvis_own_words_is_ignored(client):
    c, server = client
    with c.websocket_connect("/ws/voice") as ws:
        ws.receive_json(); ws.receive_json()
        ws.send_json({"type": "transcript", "text": "hello there", "isFinal": True})
        seen = _drain_until(ws, lambda m: m["type"] == "audio")
        # the microphone hears JARVIS: same words come back as a transcript
        ws.send_json({"type": "transcript", "text": "echo hello there", "isFinal": True})
        ws.send_json({"type": "interim", "text": "echo hello"})
        ws.send_json({"type": "transcript", "text": "what is the weather like", "isFinal": True})
        seen = _drain_until(ws, lambda m: m["type"] == "audio" and m["text"] != "Echo: hello there.")
        assert seen[-1]["text"] == "Echo: what is the weather like."
        assert [t for t, _ in server.brain_instance.turns] == ["hello there", "what is the weather like"]


def test_say_that_again_replays_without_a_brain_turn(client):
    c, server = client
    with c.websocket_connect("/ws/voice") as ws:
        ws.receive_json(); ws.receive_json()
        ws.send_json({"type": "transcript", "text": "hello there", "isFinal": True})
        seen = _drain_until(ws, lambda m: m["type"] == "audio")
        audio = seen[-1]
        ws.send_json({"type": "played", "utt": audio["utt"], "idx": audio["idx"]})
        _drain_until(ws, lambda m: m == {"type": "status", "state": "idle"})

        ws.send_json({"type": "transcript", "text": "say that again", "isFinal": True})
        seen = _drain_until(ws, lambda m: m["type"] == "audio")
        replay = seen[-1]
        assert replay["text"] == "Echo: hello there."
        assert replay["data"] == audio["data"], "identical audio bytes, not re-synthesized"
        assert server.brain_instance.turns == [("hello there", "user")], "no brain turn for the replay"


def test_a_real_question_is_not_treated_as_a_replay(client):
    """"What did you mean by that" is a real question and must reach the
    brain, unlike "say that again"."""
    c, server = client
    with c.websocket_connect("/ws/voice") as ws:
        ws.receive_json(); ws.receive_json()
        ws.send_json({"type": "transcript", "text": "hello there", "isFinal": True})
        _drain_until(ws, lambda m: m["type"] == "audio")
        ws.send_json({"type": "transcript", "text": "what did you mean by that", "isFinal": True})
        seen = _drain_until(ws, lambda m: m["type"] == "audio" and m["text"] != "Echo: hello there.")
        assert seen[-1]["text"] == "Echo: what did you mean by that."
        assert [t for t, _ in server.brain_instance.turns] == \
            ["hello there", "what did you mean by that"]


def test_say_that_again_with_nothing_said_yet(client):
    c, server = client
    with c.websocket_connect("/ws/voice") as ws:
        ws.receive_json(); ws.receive_json()
        ws.send_json({"type": "transcript", "text": "say that again", "isFinal": True})
        seen = _drain_until(ws, lambda m: m["type"] == "audio")
        assert seen[-1]["text"] == server.NOTHING_TO_REPLAY_LINE
        assert server.brain_instance.turns == []


def test_speech_corrections_still_apply(client):
    c, server = client
    with c.websocket_connect("/ws/voice") as ws:
        ws.receive_json(); ws.receive_json()
        ws.send_json({"type": "transcript", "text": "open cloud code", "isFinal": True})
        _drain_until(ws, lambda m: m["type"] == "audio")
        assert server.brain_instance.turns[0][0] == "open Claude Code"


def test_brain_not_ready_says_so_instead_of_hanging(client):
    c, server = client
    server.brain_instance.ready = False
    with c.websocket_connect("/ws/voice") as ws:
        ws.receive_json(); ws.receive_json()
        ws.send_json({"type": "transcript", "text": "hello", "isFinal": True})
        seen = _drain_until(ws, lambda m: m["type"] == "audio")
        assert "still starting" in seen[-1]["text"]
        assert server.brain_instance.turns == []


def test_lifespan_builds_brain_without_spawning_under_test(client):
    c, server = client
    # the fixture replaced brain_instance after startup; the one lifespan built must not be running
    assert server.speech is not None
    assert server.brain_instance.turns == []


# ── failure paths (from the Task 7 review) ──────────────────────────────

class ExplodingBrain(FakeBrain):
    async def turn(self, text, origin="user", on_delta=None, on_tool=None):
        self.turns.append((text, origin))
        raise RuntimeError("boom")


def test_a_raising_turn_still_ends_the_utterance_and_speaks_a_recovery_line(client):
    c, server = client
    server.brain_instance = ExplodingBrain()
    with c.websocket_connect("/ws/voice") as ws:
        ws.receive_json(); ws.receive_json()
        ws.send_json({"type": "transcript", "text": "hello", "isFinal": True})
        seen = _drain_until(ws, lambda m: m["type"] == "audio")
        assert "lost my train of thought" in seen[-1]["text"]
        # the failed turn's utterance was closed, not left open: a new turn plays normally
        server.brain_instance = FakeBrain()
        ws.send_json({"type": "played", "utt": seen[-1]["utt"], "idx": seen[-1]["idx"]})
        ws.send_json({"type": "transcript", "text": "still there", "isFinal": True})
        _drain_until(ws, lambda m: m["type"] == "audio" and m["text"] == "Echo: still there.")


def test_voice_emit_raises_for_content_with_no_client_but_not_for_status(client):
    """The scheduler abandons an utterance whose audio reaches nobody (instead of
    waiting forever for an ack); status frames into the void are simply lost."""
    import asyncio
    c, server = client
    assert not server.voice_clients
    with pytest.raises(server.NoVoiceClient):
        asyncio.run(server._voice_emit({"type": "audio", "utt": 1, "idx": 0, "data": "", "text": "x"}))
    with pytest.raises(server.NoVoiceClient):
        asyncio.run(server._voice_emit({"type": "text", "text": "x"}))
    asyncio.run(server._voice_emit({"type": "status", "state": "idle"}))      # no raise
    asyncio.run(server._voice_emit({"type": "stop"}))                          # no raise


def test_a_client_that_dies_mid_send_is_dropped_and_others_still_get_frames(client):
    """A frame now goes on each client's own queue and a writer sends it, so
    deadness is discovered by the writer rather than by the emit. What must
    not change is the outcome: the dead one goes, the live one is served.
    See test_voice_backpressure.py for why the queue is there at all."""
    import asyncio
    c, server = client

    class Dead:
        async def send_json(self, msg):
            raise RuntimeError("gone")

    class Alive:
        def __init__(self):
            self.got = []

        async def send_json(self, msg):
            self.got.append(msg)

    dead, alive = Dead(), Alive()

    async def scenario():
        server._add_voice_client(dead)
        server._add_voice_client(alive)
        await server._voice_emit({"type": "audio", "utt": 1, "idx": 0,
                                  "data": "", "text": "x"})
        async with asyncio.timeout(2):
            while dead in server.voice_clients or not alive.got:
                await asyncio.sleep(0.01)

    try:
        asyncio.run(scenario())
        assert alive.got and dead not in server.voice_clients
        assert alive in server.voice_clients
    finally:
        server.voice_clients.discard(alive)
        server._voice_queues.pop(alive, None)
        server._voice_writers.pop(alive, None)


def test_fmt_reset_names_the_day_when_it_is_not_today(client):
    """A seven-day window resets days away: "until 10 AM" on Monday at 10 AM is
    both wrong and confusing. Found live 2026-09-02."""
    from datetime import datetime, timedelta
    c, server = client
    now = datetime.now()

    def at(days, hour=10):
        return (now.replace(hour=hour, minute=0, second=0, microsecond=0)
                + timedelta(days=days)).timestamp()

    assert server._fmt_reset(at(0)) == "10 AM"
    assert server._fmt_reset(at(1)) == "tomorrow at 10 AM"
    three = server._fmt_reset(at(3))
    assert three.endswith(" at 10 AM") and three.split(" at ")[0].isalpha()
    far = server._fmt_reset(at(9))
    assert far.endswith(" at 10 AM") and any(ch.isdigit() for ch in far.split(" at ")[0])
    assert server._fmt_reset(None) == "later"
    assert server._fmt_reset("not a time") == "later"


# -- wake word ---------------------------------------------------------------

def test_wake_word_off_by_default_answers_everything(client):
    c, server = client
    assert server.WAKE_WORDS == ()
    assert server.is_addressed("hello there", words=(), window=30, speaking=False,
                               since_played=float("inf"), since_addressed=float("inf"))


@pytest.mark.parametrize("text, expected", [
    ("Jarvis what time is it", True),
    ("what time is it, JARVIS?", True),
    ("hey jarvis", True),
    ("what time is it", False),
    ("jarvisville is a town", False),       # a word that only starts with it
])
def test_wake_word_must_be_a_whole_word(client, text, expected):
    _, server = client
    assert server.is_addressed(text, words=("jarvis",), window=30, speaking=False,
                               since_played=float("inf"),
                               since_addressed=float("inf")) is expected


@pytest.mark.parametrize("speaking, since_played, since_addressed, expected", [
    (True, float("inf"), float("inf"), True),    # he is talking: a reply/barge-in
    (False, 5.0, float("inf"), True),            # he just finished speaking
    (False, float("inf"), 10.0, True),           # the user just spoke to him
    (False, 31.0, 45.0, False),                  # conversation has gone quiet
])
def test_follow_up_window_needs_no_wake_word(client, speaking, since_played,
                                             since_addressed, expected):
    _, server = client
    assert server.is_addressed("and tomorrow?", words=("jarvis",), window=30,
                               speaking=speaking, since_played=since_played,
                               since_addressed=since_addressed) is expected


@pytest.mark.parametrize("raw, words", [
    ("", ()), ("jarvis", ("jarvis",)), (" Jarvis , J.A.R.V.I.S ", ("jarvis", "j.a.r.v.i.s")),
])
def test_wake_words_are_parsed_from_the_setting(client, raw, words):
    _, server = client
    assert server._parse_wake_words(raw) == words


@pytest.mark.parametrize("raw, seconds", [
    ("30", 30.0), ("12.5", 12.5), ("soon", 30.0), ("-1", 30.0), ("nan", 30.0), ("99999", 30.0),
])
def test_wake_window_setting_falls_back_to_30_seconds(client, raw, seconds):
    _, server = client
    assert server._parse_wake_window(raw) == seconds


def test_without_the_wake_word_nothing_reaches_the_brain(client, monkeypatch):
    c, server = client
    monkeypatch.setattr(server, "WAKE_WORDS", ("jarvis",))
    monkeypatch.setattr(server, "_last_addressed", float("-inf"))
    with c.websocket_connect("/ws/voice") as ws:
        ws.receive_json(); ws.receive_json()
        ws.send_json({"type": "transcript", "text": "the tv says hello", "isFinal": True})
        # "travis" is corrected to JARVIS before the check, so it counts
        ws.send_json({"type": "transcript", "text": "travis what time is it", "isFinal": True})
        seen = _drain_until(ws, lambda m: m["type"] == "audio")
        assert seen[-1]["text"] == "Echo: JARVIS what time is it."
        assert [t for t, _ in server.brain_instance.turns] == ["JARVIS what time is it"]


def test_every_user_turn_carries_the_current_time(client, monkeypatch):
    """The brain lives for hours and only its launch prompt said the time, so
    "what time is it?" was a guess. Each spoken turn now starts with the clock."""
    c, server = client
    monkeypatch.setattr(server, "_with_clock", server._real_with_clock)
    monkeypatch.setattr(server, "_clock_stamp", lambda: "[Now: Monday, December 14, 2026, 4:21 PM CST]")
    with c.websocket_connect("/ws/voice") as ws:
        ws.receive_json(); ws.receive_json()
        ws.send_json({"type": "transcript", "text": "what time is it", "isFinal": True})
        _drain_until(ws, lambda m: m["type"] == "audio")
    assert server.brain_instance.turns == [
        ("[Now: Monday, December 14, 2026, 4:21 PM CST]\nwhat time is it", "user")]


def test_the_clock_stamp_is_the_real_local_time(client):
    from datetime import datetime
    c, server = client
    stamp = server._clock_stamp()
    now = datetime.now().astimezone()
    assert stamp.startswith("[Now: ") and stamp.endswith("]")
    assert now.strftime("%A") in stamp and str(now.year) in stamp
    assert " 0" not in stamp.split(", ")[-1][:2]     # "4:21 PM", never "04:21 PM"

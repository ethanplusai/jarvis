"""The "Good evening, sir" greeting is spoken once per server run, not on every reconnect."""
import importlib

import pytest


@pytest.fixture
def srv(monkeypatch):
    monkeypatch.setenv("JARVIS_BRAIN_AUTOSTART", "0")
    server = importlib.import_module("server")
    monkeypatch.setattr(server, "_greeted", False)
    monkeypatch.setattr(server, "_last_greeting_time", 0.0)
    return server


def test_greets_the_first_connection_only(srv, monkeypatch):
    monkeypatch.delenv("JARVIS_GREETING", raising=False)
    assert srv._should_greet(1000.0)
    srv._greeted = True
    srv._last_greeting_time = 1000.0
    assert not srv._should_greet(1000.0 + 3600)      # an hour later: still silent


def test_off_never_greets(srv, monkeypatch):
    monkeypatch.setenv("JARVIS_GREETING", "off")
    assert not srv._should_greet(1000.0)


def test_always_keeps_the_old_minute_rule(srv, monkeypatch):
    monkeypatch.setenv("JARVIS_GREETING", "always")
    srv._greeted, srv._last_greeting_time = True, 1000.0
    assert not srv._should_greet(1030.0)
    assert srv._should_greet(1100.0)

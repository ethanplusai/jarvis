"""The wake-word gate: JARVIS answers only when addressed by name."""
import pytest

import wake_word
from wake_word import WakeGate, is_bare_name, mentions_name


class Clock:
    def __init__(self):
        self.t = 1000.0

    def __call__(self):
        return self.t


@pytest.fixture
def clock():
    return Clock()


def gate(clock, arm=10.0, followup=0.0):
    return WakeGate(arm_seconds=arm, followup_seconds=followup, clock=clock)


@pytest.mark.parametrize("text", ["Jarvis", "jarvis.", "Hey Jarvis?", "OK, JARVIS!", "um jarvis"])
def test_bare_name(text):
    assert is_bare_name(text)


@pytest.mark.parametrize("text", ["Jarvis open the folder", "what time is it", "", "Jarvis's folder please"])
def test_not_bare_name(text):
    assert not is_bare_name(text)


def test_name_is_found_anywhere_but_not_inside_other_words():
    assert mentions_name("open the chitauri folder, Jarvis")
    assert mentions_name("hey jervis what's up")
    assert not mentions_name("jarvisian prose")
    assert not mentions_name("open the folder")


def test_sentence_without_name_is_ignored(clock):
    assert gate(clock).hears_final("open the folder") == "ignore"


def test_sentence_with_name_is_a_command(clock):
    assert gate(clock).hears_final("Jarvis, open the folder") == "command"


def test_bare_name_arms_the_next_sentence_within_the_window(clock):
    g = gate(clock)
    assert g.hears_final("Jarvis") == "wake"
    clock.t += 4
    assert g.hears_final("open the folder") == "command"


def test_window_expires(clock):
    g = gate(clock)
    g.hears_final("Jarvis")
    clock.t += 11
    assert g.hears_final("open the folder") == "ignore"


def test_window_is_one_sentence_once_closed(clock):
    g = gate(clock)
    g.hears_final("Jarvis")
    assert g.hears_final("open the folder") == "command"
    g.close()                     # the server closes it once the sentence is accepted
    assert g.hears_final("and delete everything") == "ignore"


def test_window_survives_an_echo_the_server_rejects(clock):
    # The server only closes after the echo check, so his own "Yes, sir?"
    # heard back through the mic does not use up the window.
    g = gate(clock)
    g.hears_final("Jarvis")
    assert g.hears_final("yes sir") == "command"      # echo; server drops it, does not close
    assert g.hears_final("open the folder") == "command"


def test_interim_cannot_interrupt_unless_addressed(clock):
    g = gate(clock)
    assert not g.hears_interim("the weather today is")
    assert g.hears_interim("Jarvis stop")
    g.arm()
    assert g.hears_interim("stop")


def test_followup_window_off_by_default(clock):
    g = gate(clock)
    g.reply_finished()
    assert g.hears_final("yes") == "ignore"


def test_followup_window_when_configured(clock):
    g = gate(clock, followup=8.0)
    g.reply_finished()
    clock.t += 5
    assert g.hears_final("yes") == "command"


def test_enabled_reads_the_environment(monkeypatch):
    monkeypatch.setenv("JARVIS_WAKE_WORD", "true")
    assert wake_word.enabled()
    monkeypatch.setenv("JARVIS_WAKE_WORD", "false")
    assert not wake_word.enabled()
    monkeypatch.delenv("JARVIS_WAKE_WORD")
    assert not wake_word.enabled()

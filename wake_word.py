"""
wake_word.py — JARVIS answers only when addressed by name.

With JARVIS_WAKE_WORD on, a heard sentence reaches the brain only if it says
"Jarvis" (or a common mis-hearing of it), or if it comes right after a bare
"Jarvis". Everything else in the room — the television, a phone call, someone
talking to someone else — is ignored: no reply, no action, and no cutting him
off mid-sentence.

  "Jarvis, open the chitauri folder"  -> passed through as it is
  "Jarvis."  ...  "open the folder"     -> the bare name arms the gate; the
                                           next sentence within the window passes
  "open the folder"                     -> ignored

A short follow-up window after he finishes speaking (JARVIS_WAKE_FOLLOWUP_SECONDS,
default 0 = off) lets "yes" answer his question without the name.

Pure and clock-injected so it can be tested without a microphone.
"""
from __future__ import annotations

import os
import re
import time
from typing import Callable, Optional

# The name as speech recognisers actually write it. "Travis"/"jarves" are
# already rewritten to JARVIS by server.STT_CORRECTIONS before this runs.
WAKE_PATTERN = re.compile(
    r"\b(?:jarvis|jarvas|jarviss|jervis|javis|jarvie|jarvi)\b",
    re.IGNORECASE)

# What may sit around a bare "Jarvis" and still count as just the name.
_FILLER = re.compile(r"^(?:hey|hi|ok|okay|yo|oi|um|uh|so)?[\s,.!?]*$", re.IGNORECASE)


def enabled() -> bool:
    return os.getenv("JARVIS_WAKE_WORD", "false").strip().lower() in ("1", "true", "yes", "on")


def _seconds(name: str, default: float) -> float:
    try:
        return max(0.0, float(os.getenv(name, str(default))))
    except ValueError:
        return default


def mentions_name(text: str) -> bool:
    return bool(WAKE_PATTERN.search(text or ""))


def is_bare_name(text: str) -> bool:
    """"Jarvis", "Hey Jarvis?", "Jarvis..." — the name and nothing to do."""
    if not mentions_name(text):
        return False
    rest = WAKE_PATTERN.sub(" ", text)
    return bool(_FILLER.match(rest.strip()))


class WakeGate:
    """Decides, per heard sentence, whether JARVIS is being spoken to."""

    def __init__(self, *, arm_seconds: Optional[float] = None,
                 followup_seconds: Optional[float] = None,
                 clock: Callable[[], float] = time.monotonic):
        self.arm_seconds = (arm_seconds if arm_seconds is not None
                            else _seconds("JARVIS_WAKE_ARM_SECONDS", 10.0))
        self.followup_seconds = (followup_seconds if followup_seconds is not None
                                 else _seconds("JARVIS_WAKE_FOLLOWUP_SECONDS", 0.0))
        self._clock = clock
        self._open_until = 0.0

    @property
    def is_open(self) -> bool:
        return self._clock() < self._open_until

    def arm(self, seconds: Optional[float] = None) -> None:
        """Accept the next sentence without the name, for `seconds`."""
        span = self.arm_seconds if seconds is None else seconds
        if span > 0:
            self._open_until = max(self._open_until, self._clock() + span)

    def close(self) -> None:
        self._open_until = 0.0

    def reply_finished(self) -> None:
        """He has just finished answering: open the follow-up window, if any."""
        if self.followup_seconds > 0:
            self.arm(self.followup_seconds)

    def hears_interim(self, text: str) -> bool:
        """May this partial sentence interrupt or wake him? Never changes state."""
        return self.is_open or mentions_name(text)

    def hears_final(self, text: str) -> str:
        """One finished sentence -> "command", "wake" (bare name) or "ignore".

        A sentence let through by an open window does NOT close it here: the
        caller closes it (`close()`) once the sentence has passed the echo
        check, so his own "Yes, sir?" coming back through the microphone cannot
        use up the window meant for the user's command.
        """
        if is_bare_name(text):
            self.arm()
            return "wake"
        if mentions_name(text):
            return "command"
        if self.is_open:
            return "command"
        return "ignore"

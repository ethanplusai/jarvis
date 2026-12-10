"""Post a message into a running Claude Code session.

The wire format is one JSON line on the session's inbox Unix socket. It carries
PEER authority, not the user's: the session receives it as a new turn (or
queues it between tool calls if busy), but it cannot dismiss a permission
prompt or a modal dialog. On this machine those are the two `waitingFor`
reasons that actually occur, so the caller must check before promising a fix.
"""

from __future__ import annotations

import json
import os
import socket
from pathlib import Path

import winplat

SENT = "sent"          # the bytes left over the socket — NOT that the target
                        # session accepted or even received them; no reply is
                        # ever read back to confirm that
NOT_LIVE = "not_live"
REFUSED = "refused"
FAILED = "failed"


def post_to_session(socket_path: str | None, prompt: str,
                    timeout: float = 5.0) -> str:
    """Deliver one prompt. Returns `sent`, `not_live`, `refused`, or `failed`.

    A missing socket file and a stale one left by a dead process are both
    `not_live`: from the user's point of view there is nothing to talk to.
    """
    if not prompt or not prompt.strip():
        return REFUSED
    if not socket_path:
        return NOT_LIVE
    if not winplat.is_named_pipe_path(socket_path) and not Path(socket_path).exists():
        return NOT_LIVE

    lines = []
    # What is actually known about this token, recorded so nobody "fixes" it
    # into something it cannot be: it is optional on macOS (the target may
    # require none at all); we can only ever send OUR OWN — there is no way
    # to look up another process's; tokens observably differ between
    # sessions (3 distinct values seen across 7 live sessions on one
    # machine, and a server started from a plain terminal has none). If the
    # target validates a token and ours does not match — or it has none and
    # we send one — the send below can fail silently from our side: a
    # successful `sendall` proves the bytes left this process, not that the
    # target accepted them. See the SENT docstring above and the wording at
    # the call site in server.py's `_perform_staged_steers`.
    token = os.getenv("CLAUDE_CODE_MESSAGING_TOKEN", "")
    if token:
        lines.append(json.dumps({"type": "auth", "token": token}))
    lines.append(json.dumps({"type": "user",
                             "message": {"role": "user", "content": prompt.strip()}}))
    payload = ("\n".join(lines) + "\n").encode()

    if winplat.is_named_pipe_path(socket_path):
        return _post_to_pipe(socket_path, payload, timeout)

    sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    sock.settimeout(timeout)
    try:
        sock.connect(socket_path)
    except (ConnectionRefusedError, FileNotFoundError):
        return NOT_LIVE           # a stale .sock from a process that has gone
    except OSError:
        return FAILED
    try:
        sock.sendall(payload)
    except OSError:
        return FAILED
    finally:
        try:
            sock.close()
        except OSError:
            pass
    return SENT


def _post_to_pipe(pipe_path: str, payload: bytes, timeout: float) -> str:
    """The Windows transport: same JSON lines, written to the session's pipe.

    Claude Code on Windows publishes `messagingSocketPath` as a named pipe
    (`\\\\.\\pipe\\LOCAL\\cc-msg-...`) rather than a Unix socket. WaitNamedPipe
    first, bounded by `timeout`, so a busy listener is waited for rather than
    failing with PIPE_BUSY, and a vanished one is `not_live` without blocking.
    """
    import winplat as _w
    if not _w.IS_WINDOWS:
        return FAILED
    import ctypes
    from ctypes import wintypes
    k32 = ctypes.WinDLL("kernel32", use_last_error=True)
    k32.WaitNamedPipeW.argtypes = [wintypes.LPCWSTR, wintypes.DWORD]
    k32.WaitNamedPipeW.restype = wintypes.BOOL
    if not k32.WaitNamedPipeW(pipe_path, max(1, int(timeout * 1000))):
        err = ctypes.get_last_error()
        return NOT_LIVE if err == _w.ERROR_FILE_NOT_FOUND else FAILED
    try:
        with open(pipe_path, "wb", buffering=0) as pipe:
            pipe.write(payload)
    except FileNotFoundError:
        return NOT_LIVE
    except OSError:
        return FAILED
    return SENT

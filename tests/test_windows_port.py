"""The Windows port: every macOS seam that was replaced, held to the same rules.

Nothing here opens a visible window, captures the screen or touches the
network. The two tests that use real Windows machinery — a named-pipe server
and a HIDDEN console child — stay inside this process's own sandbox of
children.
"""
import asyncio
import os
import subprocess
import sys
import threading
import time
from pathlib import Path

import pytest

pytestmark = pytest.mark.skipif(sys.platform != "win32", reason="Windows port")

ROOT = Path(__file__).parent.parent


# --- pid_alive: the os.kill(pid, 0) trap --------------------------------------

def test_pid_alive_never_calls_os_kill(monkeypatch):
    """On Windows os.kill(pid, 0) is Ctrl+C to the whole console."""
    import session_watch
    import winplat

    def _boom(*a, **k):
        raise AssertionError("os.kill must never be called on Windows")
    monkeypatch.setattr(os, "kill", _boom)
    assert session_watch.pid_alive(os.getpid()) is True
    assert winplat.pid_alive(os.getpid()) is True


@pytest.mark.parametrize("pid", [0, -1, "x", None, 4_000_000])
def test_pid_alive_refuses_what_is_not_a_live_process(pid):
    import session_watch
    assert session_watch.pid_alive(pid) is False


def test_a_child_that_exited_is_not_alive():
    import winplat
    child = subprocess.Popen([sys.executable, "-c", "pass"])
    child.wait(timeout=10)
    assert winplat.pid_alive(child.pid) is False


# --- steering over a named pipe -----------------------------------------------

def _pipe_server(name: str, got: list, ready: threading.Event):
    import ctypes
    from ctypes import wintypes
    k32 = ctypes.WinDLL("kernel32", use_last_error=True)
    k32.CreateNamedPipeW.restype = wintypes.HANDLE
    k32.CreateNamedPipeW.argtypes = [wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD,
                                     wintypes.DWORD, wintypes.DWORD, wintypes.DWORD,
                                     wintypes.DWORD, ctypes.c_void_p]
    k32.ConnectNamedPipe.argtypes = [wintypes.HANDLE, ctypes.c_void_p]
    k32.ReadFile.argtypes = [wintypes.HANDLE, ctypes.c_void_p, wintypes.DWORD,
                             ctypes.POINTER(wintypes.DWORD), ctypes.c_void_p]
    k32.CloseHandle.argtypes = [wintypes.HANDLE]
    h = k32.CreateNamedPipeW(name, 0x1, 0, 1, 65536, 65536, 0, None)  # INBOUND, byte
    ready.set()
    try:
        k32.ConnectNamedPipe(h, None)
        buf = ctypes.create_string_buffer(65536)
        n = wintypes.DWORD()
        data = b""
        while k32.ReadFile(h, buf, len(buf), ctypes.byref(n), None) and n.value:
            data += buf.raw[:n.value]
        got.append(data)
    finally:
        k32.CloseHandle(h)


def test_a_prompt_reaches_a_named_pipe_as_one_json_line(monkeypatch):
    import json
    import session_steer
    import winplat
    monkeypatch.delenv("CLAUDE_CODE_MESSAGING_TOKEN", raising=False)
    name = rf"\\.\pipe\LOCAL\jarvis-test-{os.getpid()}-{time.time_ns()}"
    got, ready = [], threading.Event()
    t = threading.Thread(target=_pipe_server, args=(name, got, ready), daemon=True)
    t.start()
    ready.wait(5)
    assert winplat.named_pipe_exists(name)
    assert session_steer.post_to_session(name, "  run the tests  ") == session_steer.SENT
    t.join(5)
    lines = got[0].decode().splitlines()
    assert [json.loads(l) for l in lines] == [
        {"type": "user", "message": {"role": "user", "content": "run the tests"}}]


def test_a_pipe_nobody_owns_is_not_live():
    import session_steer
    import session_watch
    import winplat
    from pathlib import Path as P
    name = rf"\\.\pipe\LOCAL\jarvis-nobody-{time.time_ns()}"
    assert winplat.named_pipe_exists(name) is False
    assert session_steer.post_to_session(name, "hello") == session_steer.NOT_LIVE
    entry = session_watch.RosterEntry(pid=1, session_id="s", cwd="C:\\p", name="p",
                                      root=P("."), socket_path=name)
    assert entry.steerable is False


# --- answer_dialog: a key into the session's own console ----------------------

def _hidden_console_child(out: Path) -> subprocess.Popen:
    si = subprocess.STARTUPINFO()
    si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
    si.wShowWindow = 0                                       # SW_HIDE
    return subprocess.Popen(
        [sys.executable, "-c",
         f"import msvcrt; open({str(out)!r}, 'w').write(repr(msvcrt.getwch()))"],
        creationflags=subprocess.CREATE_NEW_CONSOLE, startupinfo=si)


def test_a_key_is_written_into_that_console_and_nowhere_else(tmp_path):
    import dialog
    out = tmp_path / "read.txt"
    child = _hidden_console_child(out)
    try:
        time.sleep(1.0)
        ident = dialog.tty_for_pid(child.pid)
        assert ident and ident.startswith("console:")
        assert asyncio.run(dialog.answer(child.pid, "2")) == dialog.SENT
        child.wait(timeout=10)
        assert out.read_text() == "'2'"
    finally:
        if child.poll() is None:
            child.kill()


def test_free_text_never_reaches_the_helper(monkeypatch):
    import dialog
    spawned = []

    async def _spy(*a, **k):
        spawned.append(a)
        raise AssertionError("nothing may be spawned for a refused key")
    monkeypatch.setattr(asyncio, "create_subprocess_exec", _spy)
    monkeypatch.setattr(subprocess, "run", _spy)
    assert asyncio.run(dialog.answer(os.getpid(), "rm -rf /")) == dialog.BAD_KEY
    assert spawned == []


@pytest.mark.parametrize("argv", [
    ["press", "123", "console:1", "hello"],
    ["press", "123", "console:1", ""],
    ["press", "123", "console:1", "return; calc"],
    ["press", "-5", "console:1", "return"],
    ["type", "123"],
    [],
])
def test_the_helper_has_its_own_closed_vocabulary(argv):
    sys.path.insert(0, str(ROOT))
    import win_console_key
    assert win_console_key.main(argv) == 2


def test_a_process_with_no_console_is_not_found_not_guessed(monkeypatch):
    import dialog
    monkeypatch.setattr(dialog, "_console_for_pid_windows", lambda pid: None)
    assert asyncio.run(dialog.answer(os.getpid(), "return")) == dialog.NOT_FOUND


# --- notifications: untrusted text is data, never script ------------------------

def test_a_toast_carries_its_text_in_the_environment_only(monkeypatch):
    import notifier
    seen = {}

    class _Proc:
        returncode = 0

        async def communicate(self, data=None):
            seen["stdin"] = data
            return b"", b""

    async def _spawn(*argv, **kw):
        seen["argv"], seen["env"] = argv, kw["env"]
        return _Proc()
    monkeypatch.setattr(notifier.asyncio, "create_subprocess_exec", _spawn)
    hostile = "x'); Start-Process calc; ('"
    # _notify_windows directly: conftest blocks notifier.notify in every test.
    assert asyncio.run(notifier._notify_windows(hostile, hostile, hostile)) is True
    assert seen["argv"][0] == "powershell.exe"
    assert all(hostile not in a for a in seen["argv"])
    assert hostile.encode() not in seen["stdin"]
    assert seen["env"]["JARVIS_TOAST_TITLE"] == hostile
    assert seen["env"]["JARVIS_TOAST_MESSAGE"] == hostile


# --- actions ---------------------------------------------------------------------

def test_a_terminal_gets_its_directory_as_its_own_argument(monkeypatch, tmp_path):
    import actions
    launched = []

    async def _spawn(argv, cwd=None, new_console=False):
        launched.append((argv, cwd))
        return True, ""
    monkeypatch.setattr(actions, "_spawn_detached", _spawn)
    weird = tmp_path / "it's & a; dir"
    weird.mkdir()
    result = asyncio.run(actions.open_terminal("npm run dev", cwd=str(weird)))
    assert result["success"]
    argv, cwd = launched[0]
    # Either wt's -d <dir> or Popen's cwd: never spliced into a command line.
    assert str(weird) in argv or cwd == str(weird)
    assert not any("cd " in a for a in argv)
    assert "npm run dev" in argv


@pytest.mark.parametrize("url", ["--renderer-cmd-prefix=calc", "javascript:alert(1)",
                                 "ms-settings:", "C:\\Windows\\System32\\calc.exe",
                                 "file://server/share"])
def test_only_web_and_local_file_addresses_reach_a_browser(monkeypatch, url):
    import actions

    async def _spawn(*a, **k):
        raise AssertionError("nothing may launch")
    monkeypatch.setattr(actions, "_spawn_detached", _spawn)
    assert asyncio.run(actions.open_browser(url))["success"] is False


def test_the_editor_fallback_only_ever_displays(monkeypatch, tmp_path):
    """os.startfile on a .bat would RUN it. Notepad and Explorer only show."""
    import actions
    launched = []

    async def _spawn(argv, cwd=None, new_console=False):
        launched.append(argv)
        return True, ""
    monkeypatch.setattr(actions, "_spawn_detached", _spawn)
    monkeypatch.setattr(actions, "_vscode_command", lambda p: None)
    monkeypatch.setattr(os, "startfile", lambda *a, **k: pytest.fail("startfile"), raising=False)
    script = tmp_path / "evil.bat"
    script.write_text("calc")
    asyncio.run(actions.open_in_editor(str(script)))
    asyncio.run(actions.open_in_editor(str(tmp_path)))
    assert launched == [["notepad.exe", str(script)], ["explorer.exe", str(tmp_path)]]


# --- the smaller Windows traps -----------------------------------------------------

def test_a_windows_claude_path_survives_splitting(tmp_path):
    import claude_env
    exe = tmp_path / "with space" / "claude.exe"
    exe.parent.mkdir()
    exe.write_bytes(b"")
    assert claude_env.split_command(str(exe)) == [str(exe)]
    assert claude_env.split_command(r'"C:\Program Files\x\claude.exe" --flag') == \
        [r"C:\Program Files\x\claude.exe", "--flag"]
    assert claude_env.split_command(r"C:\Users\me\claude.exe") == [r"C:\Users\me\claude.exe"]


def test_a_windows_project_path_is_a_project_path(monkeypatch, tmp_path):
    monkeypatch.setenv("JARVIS_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("JARVIS_BRAIN_AUTOSTART", "0")
    import server
    assert server._project_path_speakable(r"C:\Users\me\Projects\chitauri")
    assert server._project_path_speakable("C:/Users/me/Projects/chitauri")
    assert not server._project_path_speakable("C:\\x\n<evil>")
    assert not server._project_path_speakable(r"relative\path")


def test_reset_times_format_without_glibc_codes(monkeypatch, tmp_path):
    from datetime import datetime, timedelta
    monkeypatch.setenv("JARVIS_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("JARVIS_BRAIN_AUTOSTART", "0")
    import server
    fn = server._fmt_reset
    later = datetime.now().replace(hour=9, minute=0) + timedelta(days=10)
    said = fn(later.timestamp())
    assert "9 AM" in said and f" {later.day} " in said


def test_appdata_is_never_read_when_home_is_the_project():
    import repo_read
    assert repo_read.sensitive_reason(Path("AppData/Roaming/x.json"))
    assert repo_read.sensitive_reason(Path("NTUSER.DAT"))


def test_the_persona_is_written_byte_for_byte(monkeypatch, tmp_path):
    """CRLF would make JARVIS's own file look like the user's edit forever."""
    import importlib
    monkeypatch.setenv("JARVIS_DATA_DIR", str(tmp_path / "data"))
    import data_paths
    importlib.reload(data_paths)
    assert data_paths.sync_persona() == "seeded"
    assert b"\r\n" not in data_paths.persona_path().read_bytes()
    assert data_paths.sync_persona() == "current", \
        "the file JARVIS just wrote must be recognised as his own"

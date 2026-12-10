"""Windows primitives the rest of JARVIS needs, through `ctypes` only.

The project's rule is no new dependencies, and everything here is a handful
of Win32 calls, so `ctypes` (standard library) is the whole implementation.
Every function is safe to import on any platform; each one checks
`IS_WINDOWS` and returns a neutral answer elsewhere.

Why this module exists at all: on Windows, `os.kill(pid, 0)` is NOT the
harmless "does it exist?" probe it is on POSIX. `signal.CTRL_C_EVENT` is 0,
so CPython turns it into `GenerateConsoleCtrlEvent(CTRL_C_EVENT, pid)` —
which, for a pid that is not a console process-group leader, delivers Ctrl+C
to EVERY process attached to the caller's console: the JARVIS server itself,
the shell that started it, anything else in that window. (Any other signal
number is `TerminateProcess`.) The session watcher called it on every Claude
Code process on the machine, every poll. Measured here: the test suite's own
`os.kill(pid, 0)` helper took down pytest and the PowerShell running it.
`pid_alive` below is the replacement; nothing on Windows may call
`os.kill(pid, 0)`.
"""
from __future__ import annotations

import sys

IS_WINDOWS = sys.platform == "win32"

if IS_WINDOWS:
    import ctypes
    from ctypes import wintypes

    _kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)

    _kernel32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    _kernel32.OpenProcess.restype = wintypes.HANDLE
    _kernel32.GetExitCodeProcess.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)]
    _kernel32.GetExitCodeProcess.restype = wintypes.BOOL
    _kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
    _kernel32.CloseHandle.restype = wintypes.BOOL
    _kernel32.WaitNamedPipeW.argtypes = [wintypes.LPCWSTR, wintypes.DWORD]
    _kernel32.WaitNamedPipeW.restype = wintypes.BOOL
    _kernel32.QueryFullProcessImageNameW.argtypes = [
        wintypes.HANDLE, wintypes.DWORD, wintypes.LPWSTR, ctypes.POINTER(wintypes.DWORD)]
    _kernel32.QueryFullProcessImageNameW.restype = wintypes.BOOL

PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
STILL_ACTIVE = 259
ERROR_ACCESS_DENIED = 5
ERROR_FILE_NOT_FOUND = 2
ERROR_SEM_TIMEOUT = 121


def pid_alive(pid: int) -> bool:
    """True if a process with this pid is running. Never signals anything.

    OpenProcess with the least right there is, then GetExitCodeProcess:
    STILL_ACTIVE means running. ACCESS_DENIED from OpenProcess means the
    process exists but belongs to someone more privileged — it is alive.
    (A process that genuinely exited with code 259 reads as alive; that is
    the documented limitation of this API and harmless here.)
    """
    if not IS_WINDOWS:
        return False
    try:
        pid = int(pid)
    except (TypeError, ValueError):
        return False
    if pid <= 0:
        return False
    handle = _kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
    if not handle:
        return ctypes.get_last_error() == ERROR_ACCESS_DENIED
    try:
        code = wintypes.DWORD()
        if not _kernel32.GetExitCodeProcess(handle, ctypes.byref(code)):
            return False
        return code.value == STILL_ACTIVE
    finally:
        _kernel32.CloseHandle(handle)


def process_image_name(pid: int) -> str:
    """`chrome.exe` for a running pid, or "" if it cannot be read."""
    if not IS_WINDOWS:
        return ""
    handle = _kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, int(pid))
    if not handle:
        return ""
    try:
        buf = ctypes.create_unicode_buffer(1024)
        size = wintypes.DWORD(len(buf))
        if not _kernel32.QueryFullProcessImageNameW(handle, 0, buf, ctypes.byref(size)):
            return ""
        full = buf.value
        return full.rsplit("\\", 1)[-1]
    finally:
        _kernel32.CloseHandle(handle)


def is_named_pipe_path(path: str | None) -> bool:
    return bool(path) and path.replace("/", "\\").lower().startswith("\\\\.\\pipe\\")


def named_pipe_exists(path: str) -> bool:
    """Does a server currently own this named pipe? Does NOT connect to it.

    `Path(pipe).exists()` would open the pipe — which CONSUMES one of the
    server's listening instances, the same as a client connecting and
    hanging up. WaitNamedPipeW only asks: it fails with FILE_NOT_FOUND when
    no such pipe exists, and with SEM_TIMEOUT when it exists but every
    instance is busy — which is still "exists".
    """
    if not IS_WINDOWS or not is_named_pipe_path(path):
        return False
    if _kernel32.WaitNamedPipeW(path, 1):
        return True
    return ctypes.get_last_error() == ERROR_SEM_TIMEOUT

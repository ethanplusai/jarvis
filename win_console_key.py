"""Windows helper for dialog.py: identify a pid's console, or press one key in it.

Run ONLY as a short-lived child of dialog.py, started DETACHED (no console of
its own), because AttachConsole fails in a process that already has one —
and the server must keep its own. Never imported by the server.

    win_console_key.py probe <pid>                 -> prints console:<hwnd>
    win_console_key.py press <pid> <console> <key> -> prints ok | moved

Identity is the console itself, never focus. A Claude Code process in a
Windows Terminal tab, a conhost window or a VS Code terminal is attached to a
console (a ConPTY for the first and last); AttachConsole(pid) joins exactly
that one, and WriteConsoleInputW puts key events in ITS input buffer. Nothing
is brought forward and nothing else on the screen can receive the key. A
process without a console (the Claude desktop app's sessions) fails to
attach, which is `no_console` — the Windows twin of macOS's `not_found`.

The vocabulary is closed here too, independently of dialog.py: Return,
Escape, or one digit 1-9. Anything else exits 2 before attaching to anything.

Exit codes: 0 ok, 2 bad arguments/key, 3 no console, 4 access denied, 5
console changed between probe and press, 1 anything else.
"""
import ctypes
import sys
from ctypes import wintypes

KEYS = {
    "return": (0x0D, "\r"),
    "escape": (0x1B, "\x1b"),
    **{d: (0x30 + int(d), d) for d in "123456789"},
}


class KEY_EVENT_RECORD(ctypes.Structure):
    _fields_ = [("bKeyDown", wintypes.BOOL), ("wRepeatCount", wintypes.WORD),
                ("wVirtualKeyCode", wintypes.WORD), ("wVirtualScanCode", wintypes.WORD),
                ("uChar", wintypes.WCHAR), ("dwControlKeyState", wintypes.DWORD)]


class _EVENT(ctypes.Union):
    _fields_ = [("KeyEvent", KEY_EVENT_RECORD), ("_pad", ctypes.c_byte * 16)]


class INPUT_RECORD(ctypes.Structure):
    _fields_ = [("EventType", wintypes.WORD), ("Event", _EVENT)]


def main(argv: list[str]) -> int:
    if len(argv) < 2 or argv[0] not in ("probe", "press"):
        return 2
    try:
        pid = int(argv[1])
    except ValueError:
        return 2
    if pid <= 0:
        return 2
    if argv[0] == "press":
        if len(argv) != 4 or argv[3] not in KEYS:
            return 2
        expected = argv[2]

    k32 = ctypes.WinDLL("kernel32", use_last_error=True)
    k32.GetConsoleWindow.restype = wintypes.HWND
    k32.CreateFileW.restype = wintypes.HANDLE
    k32.CreateFileW.argtypes = [wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD,
                                ctypes.c_void_p, wintypes.DWORD, wintypes.DWORD,
                                wintypes.HANDLE]
    k32.WriteConsoleInputW.argtypes = [wintypes.HANDLE, ctypes.POINTER(INPUT_RECORD),
                                       wintypes.DWORD, ctypes.POINTER(wintypes.DWORD)]
    k32.CloseHandle.argtypes = [wintypes.HANDLE]

    k32.FreeConsole()                       # belt and braces: start detached
    if not k32.AttachConsole(pid):
        err = ctypes.get_last_error()
        return 4 if err == 5 else 3         # 5 = ACCESS_DENIED (elevated target)
    try:
        hwnd = k32.GetConsoleWindow() or 0
        identity = f"console:{hwnd}"
        if argv[0] == "probe":
            sys.stdout.write(identity)
            sys.stdout.flush()
            return 0
        if identity != expected:
            sys.stdout.write("moved")
            sys.stdout.flush()
            return 5

        GENERIC_READ_WRITE = 0x80000000 | 0x40000000
        handle = k32.CreateFileW("CONIN$", GENERIC_READ_WRITE, 0x1 | 0x2, None,
                                 3, 0, None)          # OPEN_EXISTING
        if handle in (None, 0, ctypes.c_void_p(-1).value):
            return 1
        try:
            vk, ch = KEYS[argv[3]]
            records = (INPUT_RECORD * 2)()
            for i, down in enumerate((True, False)):
                records[i].EventType = 0x0001          # KEY_EVENT
                ev = records[i].Event.KeyEvent
                ev.bKeyDown = down
                ev.wRepeatCount = 1
                ev.wVirtualKeyCode = vk
                ev.wVirtualScanCode = ctypes.windll.user32.MapVirtualKeyW(vk, 0)
                ev.uChar = ch
                ev.dwControlKeyState = 0
            written = wintypes.DWORD()
            if not k32.WriteConsoleInputW(handle, records, 2, ctypes.byref(written)) \
                    or written.value != 2:
                return 1
        finally:
            k32.CloseHandle(handle)
        sys.stdout.write("ok")
        sys.stdout.flush()
        return 0
    finally:
        k32.FreeConsole()


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv[1:]))
    except Exception:
        sys.exit(1)

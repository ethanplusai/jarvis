"""
holo.py — the live view of what JARVIS is doing, shown above the orb.

`describe` turns one tool call into the caption under the hologram. `Projector`
decides what to send the page while a turn the user drove is running: for tools
that act on the screen, a few frames a second of the window being worked in; for
everything else, only the caption.

The picture is of one window, the one he is working in, never of JARVIS's own
page. The rules the frames follow: captured only during a turn the user drove, only
while a visible page is there to show them, sent to that page and nowhere else.
They are never written to disk and never given to the brain.
"""
from __future__ import annotations

import asyncio
import base64
import logging
import os
import sys
from typing import Awaitable, Callable, Optional
from urllib.parse import urlsplit

log = logging.getLogger("jarvis.holo")

FRAME_SECONDS = 0.33
FRAME_EDGE = 960
LINGER_SECONDS = 4.0

_CHROME_VERBS = {"navigate": "Browsing", "computer": "Operating the browser", "form_input": "Filling a form"}
_WIN_VERBS = {"App": "Opening", "Click": "Clicking", "Move": "Moving the pointer", "Scroll": "Scrolling",
              "Type": "Typing", "Shortcut": "Pressing keys", "Snapshot": "Looking at the screen",
              "Screenshot": "Looking at the screen", "PowerShell": "Running a command"}


def enabled() -> bool:
    return os.getenv("JARVIS_SCREEN_VIEW", "true").strip().lower() not in ("0", "false", "no", "off")


def site(url: object) -> str:
    """Host and path of a web address. The query and fragment are dropped: they
    are where tokens and search terms live."""
    if not isinstance(url, str) or not url.strip():
        return ""
    text = url.strip()
    parts = urlsplit(text if "://" in text else "https://" + text)
    if parts.scheme not in ("http", "https") or not parts.hostname:
        return ""
    return (parts.hostname + parts.path.rstrip("/"))[:70]


def _base(path: object) -> str:
    if not isinstance(path, str):
        return ""
    return path.replace("\\", "/").rstrip("/").rsplit("/", 1)[-1][:60]


def describe(name: str, tool_input: Optional[dict] = None) -> Optional[dict]:
    """{"verb", "where", "screen"[, "loc"]} for a tool call, or None. Typed text
    and command text are never included."""
    inp = tool_input if isinstance(tool_input, dict) else {}
    name = str(name or "")
    where = site(inp.get("url")) or _base(inp.get("file_path") or inp.get("notebook_path") or inp.get("path"))
    out = {"verb": "", "where": where, "screen": False}
    if name.startswith("mcp__windows__"):
        tool = name.split("__", 2)[2]
        out["verb"] = _WIN_VERBS.get(tool, "Operating the desktop")
        out["screen"] = tool != "PowerShell"
        if tool == "App" and isinstance(inp.get("name"), str):
            out["app"] = inp["name"][:60]
        if tool == "App" and isinstance(inp.get("name"), str):
            out["where"] = inp["name"][:60]
        loc = inp.get("loc")
        if tool in ("Click", "Move", "Scroll") and isinstance(loc, (list, tuple)) and len(loc) == 2 \
                and all(isinstance(v, (int, float)) for v in loc):
            out["loc"] = [loc[0], loc[1]]
    elif name.startswith("mcp__claude-in-chrome__"):
        out["verb"] = _CHROME_VERBS.get(name.split("__", 2)[2], "Reading the page")
        out["screen"] = True
        out["app"] = "chrome"
    elif name.startswith("mcp__jarvis__"):
        tool = name.split("__", 2)[2]
        if tool == "open_in_browser":
            out.update(verb="Opening", screen=True, app="browser")
        elif tool in ("look_at_screen", "what_is_on_screen"):
            out.update(verb="Looking at the screen", screen=True)
        elif tool in ("read_page", "look_at_page"):
            out["verb"] = "Reading"
        else:
            out["verb"] = tool.replace("_", " ").capitalize()
    else:
        out["verb"] = {"Read": "Reading", "Write": "Writing", "Edit": "Editing", "MultiEdit": "Editing",
                       "NotebookEdit": "Editing", "Glob": "Searching files", "Grep": "Searching files",
                       "Bash": "Running a command", "PowerShell": "Running a command",
                       "WebSearch": "Searching the web", "WebFetch": "Reading",
                       "Agent": "Briefing a helper", "Task": "Briefing a helper"}.get(name, "")
    if not out["verb"]:
        return None
    if "youtube.com" in out["where"] or "youtu.be" in out["where"]:
        out["verb"] = "Watching"
    return out


_BROWSERS = ("Google Chrome", "- Brave", "Microsoft​ Edge", "Microsoft Edge", "Mozilla Firefox")


def pick_window(windows: list, hint: str = "") -> Optional[object]:
    """Which window to show, from (handle, title) pairs listed front to back.

    Never JARVIS's own pages: showing the page the picture is drawn on gives an
    endless mirror of the orb. `hint` is "chrome", "browser" or an application's name; if
    nothing matches an application's name, the front-most other window is used.
    """
    others = [(h, t) for h, t in windows if t and not t.upper().startswith("JARVIS")]
    if hint == "browser":
        return next((h for h, t in others if t.endswith(_BROWSERS)), None)
    if hint == "chrome":
        return next((h for h, t in others if t.endswith("Google Chrome")), None)
    if hint:
        found = next((h for h, t in others if hint.lower() in t.lower()), None)
        if found is not None:
            return found
    return others[0][0] if others else None


def grab_frame(hint: str = "", edge: int = FRAME_EDGE) -> Optional[dict]:
    """The window JARVIS is working in, as a small PNG, with the pointer's place
    on it as fractions (None when the pointer is elsewhere). The window is drawn
    by itself, so one lying on top of it (this page, say) is not in the picture.
    {"png": None} when there is no window to show. Windows only. Blocking."""
    if sys.platform != "win32":
        return None
    import ctypes
    from ctypes import wintypes

    import screen_windows as sw

    user32, gdi32 = sw._user32, sw._gdi32
    user32.PrintWindow.argtypes = [wintypes.HWND, wintypes.HDC, wintypes.UINT]
    user32.GetWindowRect.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.RECT)]
    user32.IsIconic.argtypes = [wintypes.HWND]

    with sw._dpi_aware():
        windows: list = []

        def visit(hwnd, _data):
            if sw._is_users_window(hwnd) and not user32.IsIconic(hwnd):
                length = user32.GetWindowTextLengthW(hwnd)
                if length:
                    windows.append((hwnd, sw._text(user32.GetWindowTextW, hwnd, length + 1).strip()))
            return True

        callback = sw._WNDENUMPROC(visit)
        user32.EnumWindows(callback, 0)
        hwnd = pick_window(windows, hint)
        rect = wintypes.RECT()
        if hwnd is None or not user32.GetWindowRect(hwnd, ctypes.byref(rect)):
            return {"png": None, "cursor": None}
        full_w, full_h = rect.right - rect.left, rect.bottom - rect.top
        if full_w < 80 or full_h < 60:
            return {"png": None, "cursor": None}
        width, height = sw.fit(full_w, full_h, edge)

        screen_dc = user32.GetDC(None)
        whole_dc = gdi32.CreateCompatibleDC(screen_dc)
        small_dc = gdi32.CreateCompatibleDC(screen_dc)
        whole = gdi32.CreateCompatibleBitmap(screen_dc, full_w, full_h)
        small = gdi32.CreateCompatibleBitmap(screen_dc, width, height)
        try:
            old_whole = gdi32.SelectObject(whole_dc, whole)
            old_small = gdi32.SelectObject(small_dc, small)
            drawn = user32.PrintWindow(hwnd, whole_dc, 2)       # PW_RENDERFULLCONTENT
            gdi32.SetStretchBltMode(small_dc, sw._HALFTONE)
            gdi32.SetBrushOrgEx(small_dc, 0, 0, None)
            gdi32.StretchBlt(small_dc, 0, 0, width, height, whole_dc, 0, 0, full_w, full_h, sw._SRCCOPY)
            header = sw._BITMAPINFOHEADER()
            header.biSize = ctypes.sizeof(header)
            header.biWidth, header.biHeight = width, -height
            header.biPlanes, header.biBitCount = 1, 32
            pixels = ctypes.create_string_buffer(width * height * 4)
            gdi32.SelectObject(small_dc, old_small)
            lines = gdi32.GetDIBits(small_dc, small, 0, height, pixels, ctypes.byref(header), 0)
            gdi32.SelectObject(whole_dc, old_whole)
        finally:
            for bitmap in (whole, small):
                gdi32.DeleteObject(bitmap)
            for dc in (whole_dc, small_dc):
                gdi32.DeleteDC(dc)
            user32.ReleaseDC(None, screen_dc)
        point = wintypes.POINT()
        ctypes.windll.user32.GetCursorPos(ctypes.byref(point))
    bgra = pixels.raw
    if not drawn or lines != height or sw._is_blank(sw.sample_pixels(width, height, bgra)):
        return {"png": None, "cursor": None}
    x, y = (point.x - rect.left) / full_w, (point.y - rect.top) / full_h
    return {
        "png": base64.b64encode(sw.encode_png(width, height, bgra)).decode("ascii"),
        "cursor": [x, y] if 0 <= x <= 1 and 0 <= y <= 1 else None,
        "screen": [rect.left, rect.top, full_w, full_h],
    }


class Projector:
    def __init__(self, emit: Callable[[dict], Awaitable[None]], watching: Callable[[], bool],
                 grab: Callable[[str], Optional[dict]] = grab_frame):
        self._emit, self._watching, self._grab = emit, watching, grab
        self._task: Optional[asyncio.Task] = None
        self._until: Optional[float] = None   # None: the turn is still running
        self._screen = False
        self._rect: Optional[list] = None
        self._hint = ""

    async def tool(self, name: str, tool_input: Optional[dict] = None) -> None:
        desc = describe(name, tool_input) if enabled() else None
        if desc:
            await self.show(desc)

    async def show(self, desc: dict, seconds: Optional[float] = None) -> None:
        loop = asyncio.get_running_loop()
        self._until = None if seconds is None else loop.time() + seconds
        self._screen = bool(desc.get("screen"))
        if self._screen:
            self._hint = desc.get("app", self._hint)
        msg = {"type": "holo", "on": True, "verb": desc["verb"], "where": desc.get("where", ""),
               "screen": self._screen}
        loc, rect = desc.get("loc"), self._rect
        if loc and rect:
            msg["click"] = [(loc[0] - rect[0]) / rect[2], (loc[1] - rect[1]) / rect[3]]
        await self._emit(msg)
        if self._task is None or self._task.done():
            self._task = loop.create_task(self._run())

    def finish(self) -> None:
        """The turn is over: let the picture linger a moment, then switch off."""
        if self._task is not None and not self._task.done() and self._until is None:
            self._until = asyncio.get_running_loop().time() + LINGER_SECONDS

    async def _run(self) -> None:
        loop = asyncio.get_running_loop()
        try:
            while self._until is None or loop.time() < self._until:
                started = loop.time()
                if self._screen and self._watching():
                    try:
                        frame = await asyncio.to_thread(self._grab, self._hint)
                    except Exception:
                        log.warning("screen frame failed", exc_info=True)
                        self._screen, frame = False, None
                    if frame:
                        self._rect = frame.pop("screen", self._rect)
                        await self._emit({"type": "holo_frame", **frame})
                await asyncio.sleep(max(0.05, FRAME_SECONDS - (loop.time() - started)))
        finally:
            try:
                await self._emit({"type": "holo", "on": False})
            except Exception:
                pass

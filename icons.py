"""
icons.py — the real Windows icon for a file type, as a PNG.

The activity animations around the orb show the icons Windows itself shows for
the kinds of file JARVIS is working on (a .py, a .docx, a .pdf...), not drawn
stand-ins. They come from the shell (`ExtractAssociatedIcon`), are cached on
disk after the first request, and are served by `GET /api/icon/{ext}`.

Only an extension is ever taken, validated to `[a-z0-9]{1,10}`; the temporary
file that asks the shell about it is empty, lives in the temp folder under a
random name, and is deleted at once. Windows only: elsewhere there is no icon
and the page keeps its drawn fallback.
"""
from __future__ import annotations

import base64
import logging
import os
import re
import subprocess
import sys
import threading
from pathlib import Path
from typing import Optional

import data_paths

log = logging.getLogger("jarvis.icons")

_EXT_RE = re.compile(r"^[a-z0-9]{1,10}$")
_lock = threading.Lock()
_missing: set[str] = set()      # asked the shell, got nothing: do not ask again this run

# What the animations ask for most. Pre-warmed in one PowerShell run at startup.
COMMON = ("py", "ts", "tsx", "js", "json", "md", "txt", "html", "css", "yml", "toml", "sh", "ps1", "bat",
          "docx", "xlsx", "pptx", "pdf", "csv", "png", "jpg", "svg", "zip", "mp4", "rtf", "sqlite")

_SCRIPT = r"""
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
foreach ($ext in ($env:JARVIS_ICON_EXTS -split ',')) {
    $p = Join-Path ([IO.Path]::GetTempPath()) ('jarvis_icon_' + [guid]::NewGuid().ToString('N') + '.' + $ext)
    try {
        New-Item -ItemType File -Path $p -Force | Out-Null
        $ic = [System.Drawing.Icon]::ExtractAssociatedIcon($p)
        $bmp = $ic.ToBitmap(); $ms = New-Object IO.MemoryStream
        $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
        [Console]::Out.WriteLine($ext + ':' + [Convert]::ToBase64String($ms.ToArray()))
    } catch { } finally { Remove-Item $p -Force -ErrorAction SilentlyContinue }
}
"""


def valid_ext(ext: str) -> bool:
    return bool(_EXT_RE.fullmatch(ext or ""))


def cache_dir() -> Path:
    d = data_paths.memory_dir().parent / "icons"
    d.mkdir(parents=True, exist_ok=True)
    return d


def available() -> bool:
    return sys.platform == "win32"


def _extract(exts: list[str]) -> dict[str, bytes]:
    """Ask the shell for each extension's icon, in ONE PowerShell process."""
    if not available() or not exts:
        return {}
    script = base64.b64encode(_SCRIPT.encode("utf-16-le")).decode()
    env = dict(os.environ, JARVIS_ICON_EXTS=",".join(exts))
    try:
        out = subprocess.run(
            ["powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", script],
            capture_output=True, text=True, timeout=60, env=env,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)).stdout
    except (OSError, subprocess.SubprocessError) as e:
        log.warning(f"icon extraction failed: {e}")
        return {}
    found: dict[str, bytes] = {}
    for line in out.splitlines():
        ext, _, b64 = line.strip().partition(":")
        if ext and b64 and valid_ext(ext):
            try:
                found[ext] = base64.b64decode(b64)
            except ValueError:
                pass
    return found


def get_icon(ext: str) -> Optional[bytes]:
    """PNG bytes for a file extension, or None (not Windows, or no icon)."""
    ext = (ext or "").lower().lstrip(".")
    if not valid_ext(ext) or not available():
        return None
    path = cache_dir() / f"{ext}.png"
    try:
        if path.is_file() and path.stat().st_size > 0:
            return path.read_bytes()
    except OSError:
        pass
    with _lock:
        if ext in _missing:
            return None
        found = _extract([ext])
        if ext not in found:
            _missing.add(ext)
            return None
        try:
            path.write_bytes(found[ext])
        except OSError:
            pass
        return found[ext]


def warm(exts: tuple[str, ...] = COMMON) -> int:
    """Fill the cache for the common types in one go. Returns how many were added."""
    if not available():
        return 0
    todo = [e for e in exts if not (cache_dir() / f"{e}.png").is_file()]
    if not todo:
        return 0
    with _lock:
        found = _extract(todo)
        for e, png in found.items():
            try:
                (cache_dir() / f"{e}.png").write_bytes(png)
            except OSError:
                pass
        return len(found)

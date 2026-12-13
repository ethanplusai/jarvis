"""
memory_vault.py — JARVIS's persistent brain, backed up as compact binary.

Every memory JARVIS keeps (the Markdown in memory/, projects/, journal/, the
MEMORY.md and LESSONS.md indexes) is packed into ONE file per snapshot:

    brain-<UTC yyyymmddThhmmss>-<sha256[:12]>.jvb

A .jvb is LZMA (xz, preset 9 | EXTREME) over a compact JSON object
{"v":1,"t":<unix>,"f":{<relative path>: <text>}} with no whitespace. Text
compresses far better together than file by file, and the stdlib does it with
no new dependency. The hash is of the uncompressed payload's file map, so an
unchanged brain writes nothing; only the newest KEEP snapshots are kept.

    python memory_vault.py snapshot        # write one now
    python memory_vault.py list            # what is in the vault
    python memory_vault.py restore [file]  # newest by default; writes files back

The vault defaults to <repo>/Memory (JARVIS_MEMORY_VAULT overrides).
"""
from __future__ import annotations

import hashlib
import json
import lzma
import os
import sys
import time
from pathlib import Path

import data_paths

VERSION = 1
SUFFIX = ".jvb"
KEEP = int(os.getenv("JARVIS_MEMORY_VAULT_KEEP", "60"))
_FILTERS = [{"id": lzma.FILTER_LZMA2, "preset": 9 | lzma.PRESET_EXTREME}]
# What counts as memory, relative to the brain home (data/jarvis).
_INCLUDE_DIRS = ("memory", "projects", "journal")
_INCLUDE_FILES = ("MEMORY.md", "LESSONS.md")


def vault_dir() -> Path:
    override = os.getenv("JARVIS_MEMORY_VAULT", "").strip()
    return Path(override) if override else Path(__file__).parent / "Memory"


def brain_home() -> Path:
    return data_paths.memory_dir().parent


def collect(home: Path | None = None) -> dict[str, str]:
    """Every memory file's text, keyed by POSIX-style relative path."""
    home = home or brain_home()
    files: dict[str, str] = {}
    for name in _INCLUDE_FILES:
        p = home / name
        if p.is_file():
            files[name] = p.read_text(encoding="utf-8", errors="replace")
    for d in _INCLUDE_DIRS:
        root = home / d
        if not root.is_dir():
            continue
        for p in sorted(root.rglob("*.md")):
            if p.is_file():
                files[p.relative_to(home).as_posix()] = p.read_text(encoding="utf-8", errors="replace")
    return files


def _digest(files: dict[str, str]) -> str:
    canon = json.dumps(files, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(canon.encode("utf-8")).hexdigest()[:12]


def encode(files: dict[str, str], when: float | None = None) -> bytes:
    payload = {"v": VERSION, "t": int(when if when is not None else time.time()), "f": files}
    raw = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    return lzma.compress(raw, format=lzma.FORMAT_XZ, filters=_FILTERS)


def decode(blob: bytes) -> dict:
    payload = json.loads(lzma.decompress(blob).decode("utf-8"))
    if payload.get("v") != VERSION or not isinstance(payload.get("f"), dict):
        raise ValueError("not a JARVIS memory snapshot")
    return payload


def snapshots(vault: Path | None = None) -> list[Path]:
    vault = vault or vault_dir()
    return sorted(vault.glob(f"brain-*{SUFFIX}")) if vault.is_dir() else []


def snapshot(home: Path | None = None, vault: Path | None = None) -> Path | None:
    """Write a snapshot if the brain changed since the last one. Returns its
    path, or None when nothing changed (or there is nothing to save)."""
    vault = vault or vault_dir()
    files = collect(home)
    if not files:
        return None
    digest = _digest(files)
    existing = snapshots(vault)
    if existing and existing[-1].stem.endswith(digest):
        return None
    vault.mkdir(parents=True, exist_ok=True)
    stamp = time.strftime("%Y%m%dT%H%M%S", time.gmtime())
    path = vault / f"brain-{stamp}-{digest}{SUFFIX}"
    tmp = path.with_suffix(".tmp")
    tmp.write_bytes(encode(files))
    os.replace(tmp, path)
    for old in snapshots(vault)[:-KEEP]:
        try:
            old.unlink()
        except OSError:
            pass
    return path


def restore(path: Path | None = None, home: Path | None = None) -> int:
    """Write a snapshot's files back into the brain home. Returns file count.
    Only paths inside the home are written; nothing else is deleted."""
    home = (home or brain_home()).resolve()
    snaps = snapshots()
    path = path or (snaps[-1] if snaps else None)
    if path is None:
        raise FileNotFoundError("the memory vault is empty")
    files = decode(Path(path).read_bytes())["f"]
    n = 0
    for rel, text in files.items():
        target = (home / rel).resolve()
        if home not in target.parents and target != home:
            continue
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(text, encoding="utf-8")
        n += 1
    return n


def _main(argv: list[str]) -> int:
    cmd = argv[1] if len(argv) > 1 else "snapshot"
    if cmd == "snapshot":
        p = snapshot()
        print(f"wrote {p} ({p.stat().st_size} bytes)" if p else "unchanged; nothing written")
    elif cmd == "list":
        for p in snapshots():
            d = decode(p.read_bytes())
            print(f"{p.name}  {p.stat().st_size:>8} bytes  {len(d['f'])} files")
    elif cmd == "restore":
        n = restore(Path(argv[2]) if len(argv) > 2 else None)
        print(f"restored {n} files")
    else:
        print(__doc__)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(_main(sys.argv))

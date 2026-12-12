"""
activity.py — what JARVIS is doing, in the words the page animates.

The brain streams every tool call as it starts. `classify_tool` turns a call
into one small dict the page draws an animation for (coding, browsing,
research, files, memory, desktop, build). It is display only: nothing here
decides or permits anything, and the dict carries a file's BASENAME at most,
never a path, and never file contents or command text.

    {"kind": "coding", "mode": "write", "file": "server.py", "ext": "py"}
"""
from __future__ import annotations

import os
import re
from typing import Optional

# A shell command that looks like a test, build or lint run.
_TEST_RE = re.compile(
    r"\b(pytest|py\.test|unittest|vitest|jest|mocha|tsc|eslint|ruff|mypy|"
    r"npm\s+(run\s+)?(test|build|lint)|pnpm\s+(run\s+)?(test|build)|yarn\s+(test|build)|"
    r"cargo\s+(test|build|check)|go\s+(test|build)|dotnet\s+(test|build)|make)\b", re.I)

# A shell command that removes files: the word in command position, so
# `docker rm` and `npm rm` are not mistaken for it.
_DELETE_RE = re.compile(
    r"(?:^|[;&|(]|\bsudo\b|\bxargs\b)\s*(?:rm|rmdir|del|erase|rd|ri|unlink|shred|remove-item)(?=\s|$)"
    r"|\bgit\s+rm\b|\bfind\b[^\n;|]*\s-delete\b", re.I | re.M)

_WRITE_TOOLS = {"Write", "Edit", "MultiEdit", "NotebookEdit"}
_SHELL_TOOLS = {"Bash", "PowerShell"}
_SEARCH_FILE_TOOLS = {"Glob", "Grep", "LS"}

_JARVIS_TOOLS = {
    "read_page": ("browsing", "read"), "look_at_page": ("browsing", "read"),
    "open_in_browser": ("browsing", "browse"),
    "read_file": ("files", "read"), "search_repo": ("files", "search"), "repo_overview": ("files", "search"),
    "github_repo": ("research", "search"),
    "recall": ("memory", "recall"), "learning_status": ("memory", "recall"),
    "remember": ("memory", "absorb"), "project_note": ("memory", "absorb"),
    "write_journal": ("memory", "absorb"),
    "teach": ("memory", "learn"), "approve_learning": ("memory", "learn"),
    "spawn_run": ("build", "start"), "start_build": ("build", "start"),
    "build_status": ("build", "check"), "run_status": ("build", "check"),
    "cancel_run": ("build", "check"), "run_command": ("build", "start"),
}
_CHROME_READ = {"get_page_text", "read_page", "find", "read_console_messages", "read_network_requests"}
_WIN_TYPING = {"Type", "Shortcut", "Clipboard", "MultiEdit"}

_EXT_RE = re.compile(r"^[a-z0-9]{1,10}$")


def _name_and_ext(inp: dict) -> tuple[Optional[str], Optional[str]]:
    """A file's basename and extension from a tool input, never a directory."""
    for key in ("file_path", "notebook_path", "path"):
        v = inp.get(key)
        if isinstance(v, str) and v.strip():
            base = os.path.basename(v.replace("\\", "/").rstrip("/"))
            return _clean(base), _ext(base)
    pat = inp.get("pattern") or inp.get("glob")
    if isinstance(pat, str):
        m = re.search(r"\*\.([A-Za-z0-9]{1,10})\b", pat)
        if m:
            return None, m.group(1).lower()
    return None, None


def _clean(name: str) -> Optional[str]:
    name = "".join(ch for ch in name if ch.isprintable())[:80].strip()
    return name or None


def _ext(name: str) -> Optional[str]:
    e = os.path.splitext(name)[1].lstrip(".").lower()
    return e if _EXT_RE.fullmatch(e) else None


def classify_tool(name: str, tool_input: Optional[dict] = None) -> Optional[dict]:
    """The animation for one tool call, or None when it has none."""
    inp = tool_input if isinstance(tool_input, dict) else {}
    name = str(name or "")
    if name in _WRITE_TOOLS:
        f, e = _name_and_ext(inp)
        return {"kind": "coding", "mode": "write", "file": f, "ext": e}
    if name in _SHELL_TOOLS:
        cmd = inp.get("command")
        cmd = cmd if isinstance(cmd, str) else ""
        if _TEST_RE.search(cmd):
            return {"kind": "coding", "mode": "test", "file": None, "ext": None}
        if _DELETE_RE.search(cmd):
            return {"kind": "files", "mode": "delete", "file": None, "ext": None}
        return {"kind": "coding", "mode": "run", "file": None, "ext": None}
    if name == "Read" or name in _SEARCH_FILE_TOOLS:
        f, e = _name_and_ext(inp)
        return {"kind": "files", "mode": "read" if name == "Read" else "search", "file": f, "ext": e}
    if name in ("Agent", "Task"):
        return {"kind": "swarm", "mode": "start", "file": None, "ext": None}
    if name == "WebSearch":
        return {"kind": "research", "mode": "search", "file": None, "ext": None}
    if name == "WebFetch":
        return {"kind": "browsing", "mode": "read", "file": None, "ext": None}
    if name.startswith("mcp__claude-in-chrome__"):
        tool = name.split("__", 2)[2]
        return {"kind": "browsing", "mode": "read" if tool in _CHROME_READ else "browse", "file": None, "ext": None}
    if name.startswith("mcp__windows__"):
        tool = name.split("__", 2)[2]
        if tool == "FileSystem" and str(inp.get("mode", "")).lower() == "delete":
            return {"kind": "files", "mode": "delete", "file": None, "ext": None}
        return {"kind": "desktop", "mode": "typing" if tool in _WIN_TYPING else "mouse", "file": None, "ext": None}
    if name.startswith("mcp__jarvis__"):
        hit = _JARVIS_TOOLS.get(name.split("__", 2)[2])
        if not hit:
            return None
        kind, mode = hit
        f, e = _name_and_ext(inp) if kind == "files" else (None, None)
        return {"kind": kind, "mode": mode, "file": f, "ext": e}
    return None


def verdict_for(name: str, tool_input: Optional[dict], is_error: bool) -> Optional[dict]:
    """Pass or fail for a finished test command, or None when we cannot tell."""
    desc = classify_tool(name, tool_input)
    if not desc or desc["mode"] != "test":
        return None
    inp = tool_input if isinstance(tool_input, dict) else {}
    if inp.get("run_in_background"):
        return None                       # "started" is not "passed"
    cmd = str(inp.get("command") or "")
    # A pipe, `;` or `||` can hide a failing exit status: never call that a pass.
    if not is_error and re.search(r"\||;|\n", cmd.strip()):
        return None
    return {"kind": "verdict", "mode": "fail" if is_error else "pass", "file": None, "ext": None}


def outcome_for(stop_reason: str) -> Optional[str]:
    """How a finished turn reads on screen."""
    if stop_reason == "result":
        return "success"
    if stop_reason in ("error", "timeout", "died"):
        return "error"
    return None

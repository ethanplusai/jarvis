"""
JARVIS Action Executor — AppleScript-based system actions.

Execute actions IMMEDIATELY, before generating any LLM response.
Each function returns {"success": bool, "confirmation": str}.
"""

import asyncio
import logging
import os
import re
import shlex
import shutil
import subprocess
import sys

log = logging.getLogger("jarvis.actions")

IS_WINDOWS = sys.platform == "win32"


# --- Windows ---------------------------------------------------------------
#
# No AppleScript on Windows, and no shell strings either: every launch below
# is an argv list handed to CreateProcess. The one place a command string is
# interpreted is the `command` given to open_terminal, which is the point of
# it (it is a command to run) and which server.py has already restricted to
# `builds.command_problem`'s metacharacter-free allowlist.

_JARVIS_TAB_COLOR = "#1E6FD9"


async def _spawn_detached(argv: list[str], cwd: str | None = None,
                          new_console: bool = False) -> tuple[bool, str]:
    """Start a GUI/console program and do not wait for it to exit."""
    flags = subprocess.CREATE_NEW_CONSOLE if new_console else 0
    try:
        await asyncio.to_thread(
            subprocess.Popen, argv, cwd=cwd or None, creationflags=flags,
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL, close_fds=True)
        return True, ""
    except OSError as e:
        return False, str(e)


async def _open_terminal_windows(command: str, cwd: str | None) -> dict:
    if cwd and not os.path.isdir(cwd):
        return {"success": False,
                "confirmation": "That folder isn't there any more, sir."}
    shell = ["powershell.exe", "-NoLogo", "-NoExit"]
    if command:
        shell += ["-Command", command]
    wt = shutil.which("wt")
    if wt:
        argv = [wt, "-w", "new", "new-tab", "--tabColor", _JARVIS_TAB_COLOR,
                "--title", "JARVIS"]
        if cwd:
            argv += ["-d", cwd]
        # `;` separates wt subcommands; escape any so it reaches PowerShell.
        argv += [a.replace(";", "\\;") for a in shell]
        ok, err = await _spawn_detached(argv)
    else:
        ok, err = await _spawn_detached(shell, cwd=cwd, new_console=True)
    if not ok:
        log.error(f"open_terminal failed: {err}")
    return {
        "success": ok,
        "confirmation": "Terminal is open, sir." if ok else "I had trouble opening a terminal, sir.",
    }


_BROWSER_PATHS = {
    "chrome": [r"%ProgramFiles%\Google\Chrome\Application\chrome.exe",
               r"%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe",
               r"%LocalAppData%\Google\Chrome\Application\chrome.exe"],
    "edge": [r"%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe",
             r"%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"],
    "firefox": [r"%ProgramFiles%\Mozilla Firefox\firefox.exe",
                r"%ProgramFiles(x86)%\Mozilla Firefox\firefox.exe"],
}
_BROWSER_NAMES = {"chrome": "Chrome", "edge": "Edge", "firefox": "Firefox"}


def _find_browser(which: str) -> str | None:
    for raw in _BROWSER_PATHS.get(which, []):
        path = os.path.expandvars(raw)
        if os.path.isfile(path):
            return path
    return shutil.which({"chrome": "chrome", "edge": "msedge",
                         "firefox": "firefox"}.get(which, which))


def _safe_url(url: str) -> bool:
    """Only web addresses and file URIs reach a browser's command line.

    A URL is its own argv entry, so it cannot break out into a shell, but a
    browser treats an argument starting with `-` as a switch — and
    `os.startfile` would hand any other scheme to whatever protocol handler
    is registered for it. So: an allowlisted scheme, nothing else.
    """
    low = url.strip().lower()
    return low.startswith(("http://", "https://", "file:///"))


async def _open_browser_windows(url: str, browser: str) -> dict:
    which = browser.lower()
    if which not in _BROWSER_PATHS:
        which = "chrome"
    if not _safe_url(url):
        return {"success": False,
                "confirmation": "I only open web addresses and local files, sir."}
    # Chrome first as asked; Edge is the Chromium browser every Windows has,
    # and it also runs the Web Speech API the voice UI needs.
    order = [which] + (["edge"] if which == "chrome" else [])
    for candidate in order:
        exe = _find_browser(candidate)
        if exe:
            ok, err = await _spawn_detached([exe, url])
            name = _BROWSER_NAMES[candidate]
            if not ok:
                log.error(f"open_browser ({name}) failed: {err}")
            return {"success": ok,
                    "confirmation": f"Pulled that up in {name}, sir." if ok
                    else f"{name} ran into a problem, sir."}
    name = _BROWSER_NAMES[which]
    return {"success": False, "confirmation": f"{name} isn't installed, sir."}

async def _mark_terminal_as_jarvis(revert_after: float = 5.0):
    """Temporarily set the front Terminal window to Ocean theme, then revert.

    Shows the user JARVIS is active in that terminal. Reverts after revert_after seconds.
    """
    # Save the current profile, switch to Ocean, then revert
    script_save = (
        'tell application "Terminal"\n'
        '    return name of current settings of front window\n'
        'end tell'
    )
    try:
        proc = await asyncio.create_subprocess_exec(
            "osascript", "-e", script_save,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        stdout, _ = await proc.communicate()
        original_profile = stdout.decode().strip()

        # Switch to Ocean
        script_set = (
            'tell application "Terminal"\n'
            '    set current settings of front window to settings set "Ocean"\n'
            'end tell'
        )
        proc2 = await asyncio.create_subprocess_exec(
            "osascript", "-e", script_set,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        await proc2.communicate()

        # Schedule revert
        if original_profile and original_profile != "Ocean":
            asyncio.get_event_loop().call_later(
                revert_after,
                lambda: asyncio.ensure_future(_revert_terminal_theme(original_profile))
            )
    except Exception:
        pass


async def _revert_terminal_theme(profile_name: str):
    """Revert a Terminal window back to its original profile."""
    escaped = applescript_escape(profile_name)
    script = (
        'tell application "Terminal"\n'
        f'    set current settings of front window to settings set "{escaped}"\n'
        'end tell'
    )
    try:
        proc = await asyncio.create_subprocess_exec(
            "osascript", "-e", script,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        await proc.communicate()
    except Exception:
        pass


def applescript_escape(s: str) -> str:
    """Escape a string for safe embedding in an AppleScript double-quoted string."""
    return s.replace("\\", "\\\\").replace('"', '\\"').replace("\r", "").replace("\n", " ")


async def open_terminal(command: str = "", cwd: str | None = None) -> dict:
    """Open a terminal, optionally in `cwd`, optionally running `command`.

    macOS: Terminal.app, marked blue for JARVIS. Windows: Windows Terminal
    (a new window with a blue tab), else a plain PowerShell console.

    `cwd` is passed separately rather than spliced in as `cd <path> &&`, so a
    directory name is never parsed by any shell on either platform.
    """
    if IS_WINDOWS:
        return await _open_terminal_windows(command, cwd)
    if cwd:
        command = f"cd {shlex.quote(cwd)}" + (f" && {command}" if command else "")
    if command:
        escaped = applescript_escape(command)
        script = (
            'tell application "Terminal"\n'
            "    activate\n"
            f'    do script "{escaped}"\n'
            "end tell"
        )
    else:
        script = (
            'tell application "Terminal"\n'
            "    activate\n"
            "end tell"
        )
    proc = await asyncio.create_subprocess_exec(
        "osascript", "-e", script,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    _, stderr = await proc.communicate()
    success = proc.returncode == 0
    if not success:
        log.error(f"open_terminal failed: {stderr.decode()}")
    else:
        await _mark_terminal_as_jarvis()
    return {
        "success": success,
        "confirmation": "Terminal is open, sir." if success else "I had trouble opening Terminal, sir.",
    }


async def open_browser(url: str, browser: str = "chrome") -> dict:
    """Open URL in user's browser (Chrome or Firefox).

    The URL goes through `applescript_escape` and nothing else. A hand-rolled
    `.replace('"', ...)` lived here and escaped the quote but not the
    BACKSLASH, which is the half that matters: AppleScript reads `\\\\` as one
    literal backslash, so a URL ending `x\\"` closes the string literal and
    everything after it is code — and `do shell script` is in that language.
    The URL arrives from a model, out of speech, possibly echoing a page or a
    README, so this is a straight line from attacker text to a shell.
    `tests/test_applescript_url_injection.py` runs the payload.
    """
    if IS_WINDOWS:
        return await _open_browser_windows(url, browser)
    escaped_url = applescript_escape(url)

    if browser.lower() == "firefox":
        app_name = "Firefox"
        script = (
            'tell application "Firefox"\n'
            "    activate\n"
            f'    open location "{escaped_url}"\n'
            "end tell"
        )
    else:
        app_name = "Chrome"
        script = (
            'tell application "Google Chrome"\n'
            "    activate\n"
            f'    open location "{escaped_url}"\n'
            "end tell"
        )

    proc = await asyncio.create_subprocess_exec(
        "osascript", "-e", script,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    _, stderr = await proc.communicate()
    success = proc.returncode == 0
    if not success:
        log.error(f"open_browser ({app_name}) failed: {stderr.decode()}")
    return {
        "success": success,
        "confirmation": f"Pulled that up in {app_name}, sir." if success else f"{app_name} ran into a problem, sir.",
    }


# Keep backward compat
async def open_chrome(url: str) -> dict:
    return await open_browser(url, "chrome")


async def get_chrome_tab_info() -> dict:
    """Read the current Chrome tab's title and URL via AppleScript.

    macOS only, and called by nothing. Windows has no scripting bridge into
    Chrome, so there it is simply empty.
    """
    if IS_WINDOWS:
        return {}
    script = (
        'tell application "Google Chrome"\n'
        "    set tabTitle to title of active tab of front window\n"
        "    set tabURL to URL of active tab of front window\n"
        '    return tabTitle & "|" & tabURL\n'
        "end tell"
    )
    try:
        proc = await asyncio.create_subprocess_exec(
            "osascript", "-e", script,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        stdout, _ = await proc.communicate()
        if proc.returncode == 0:
            result = stdout.decode().strip()
            parts = result.split("|", 1)
            if len(parts) == 2:
                return {"title": parts[0], "url": parts[1]}
        return {}
    except Exception as e:
        log.warning(f"get_chrome_tab_info failed: {e}")
        return {}


# --- Opening code where the user actually reads it -----------------------
#
# The user's words: "maybe he should be able to open code files in VS Code or
# text editor." VS Code first when it is installed, the system default
# otherwise, so this still works on a Mac that has never had it.
#
# No AppleScript and no shell: `open` is exec'd with the path as its own argv
# entry, so a filename cannot be quoted out of a script the way it can out of
# an AppleScript string literal. Containment and the sensitive-file wall are
# the CALLER's job and have already run by the time this is reached — see
# server.tool_open_in_editor.

VSCODE_APP = "/Applications/Visual Studio Code.app"


def _vscode_command(path: str) -> list[str] | None:
    """The argv that opens `path` in VS Code, or None if it is not installed."""
    if IS_WINDOWS:
        for raw in (r"%LocalAppData%\Programs\Microsoft VS Code\Code.exe",
                    r"%ProgramFiles%\Microsoft VS Code\Code.exe"):
            exe = os.path.expandvars(raw)
            if os.path.isfile(exe):
                return [exe, str(path)]
        # `code` on Windows is code.cmd, a batch file: argv through cmd.exe
        # is re-parsed, so the .cmd shim is deliberately not used.
        return None
    binary = shutil.which("code")
    if binary:
        return [binary, str(path)]
    if os.path.isdir(VSCODE_APP):
        return ["open", "-a", VSCODE_APP, str(path)]
    return None


async def open_in_editor(path: str) -> dict:
    """Open a file or directory in VS Code, else in the system default."""
    argv = _vscode_command(path)
    editor = "VS Code"
    if IS_WINDOWS:
        if argv is None:
            # NOT os.startfile: on Windows "the default handler" for a .exe,
            # .bat or .ps1 is to RUN it. Explorer for a folder, Notepad for a
            # file — both only ever display.
            if os.path.isdir(path):
                argv, editor = ["explorer.exe", str(path)], "Explorer"
            else:
                argv, editor = ["notepad.exe", str(path)], "Notepad"
        ok, err = await _spawn_detached(argv)
        if not ok:
            log.error(f"open_in_editor could not launch: {err}")
        return {"success": ok, "editor": editor,
                "confirmation": f"Opened that in {editor}, sir." if ok
                else "I couldn't open an editor, sir."}
    if argv is None:
        argv = ["open", str(path)]
        editor = "your editor"

    try:
        proc = await asyncio.create_subprocess_exec(
            *argv,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        _, stderr = await proc.communicate()
        success = proc.returncode == 0
    except OSError as e:
        log.error(f"open_in_editor could not launch: {e}")
        return {"success": False, "editor": editor,
                "confirmation": "I couldn't open an editor, sir."}

    if not success:
        log.error(f"open_in_editor failed: {stderr.decode(errors='replace')}")
    return {
        "success": success,
        "editor": editor,
        "confirmation": f"Opened that in {editor}, sir." if success
        else f"{editor} wouldn't open that, sir.",
    }


def _generate_project_name(prompt: str) -> str:
    """Generate a kebab-case project folder name from the prompt."""
    # First: check for a quoted name like "tiktok-analytics-dashboard"
    quoted = re.search(r'"([^"]+)"', prompt)
    if quoted:
        name = quoted.group(1).strip()
        # Already kebab-case or close to it
        name = re.sub(r"[^a-zA-Z0-9\s-]", "", name).strip()
        if name:
            return re.sub(r"[\s]+", "-", name.lower())

    # Second: check for "called X" or "named X" pattern
    called = re.search(r'(?:called|named)\s+(\S+(?:[-_]\S+)*)', prompt, re.IGNORECASE)
    if called:
        name = re.sub(r"[^a-zA-Z0-9-]", "", called.group(1))
        if len(name) > 3:
            return name.lower()

    # Fallback: extract meaningful words
    words = re.sub(r"[^a-zA-Z0-9\s]", "", prompt.lower()).split()
    skip = {"a", "the", "an", "me", "build", "create", "make", "for", "with", "and",
            "to", "of", "i", "want", "need", "new", "project", "directory", "called",
            "on", "desktop", "that", "application", "app", "full", "stack", "simple",
            "web", "page", "site", "named"}
    meaningful = [w for w in words if w not in skip and len(w) > 2][:4]
    return "-".join(meaningful) if meaningful else "jarvis-project"

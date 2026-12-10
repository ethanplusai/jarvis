"""
JARVIS Notifier -- macOS notification fallback.

When JARVIS needs the user's attention but no browser tab is connected to
speak through, this posts a native macOS notification instead. See
actions.py for the project's usual pattern of driving `osascript`; this
module differs from it deliberately (see below) because the text here is
attacker-influenced.

Notification titles/messages surface a Claude Code session's title or its
last message -- text that originates in someone else's transcript, not
text JARVIS wrote itself. actions.py's `applescript_escape()` handles this
by escaping quotes/backslashes before interpolating into the script
*source*. That is fine for its callers, but here we take a stronger
approach: the script never contains the untrusted text at all. It is
written once as a fixed `on run argv` handler and read from stdin, and the
title/message/subtitle are passed as trailing argv strings, which
osascript hands to the script as plain data -- never parsed as AppleScript
source. There is no escaping step to get wrong because there is nothing to
escape: a value containing `" & do shell script "..." & "` is just a
string with those characters in it.
"""

import asyncio
import logging
import shutil
import sys

log = logging.getLogger("jarvis.notifier")

# A notification is a glance, not an essay -- keep it short. These bound
# what we pass to Notification Center regardless of how long the source
# text (a session title, a transcript line) actually is.
_TITLE_MAX = 120
_SUBTITLE_MAX = 120
_MESSAGE_MAX = 300

# osascript is usually near-instant; a wedged one must not hang the caller.
_TIMEOUT_SECONDS = 5.0

# Fixed script, no untrusted text ever enters this string. Title, message,
# and subtitle arrive purely via argv (see module docstring).
_NOTIFY_SCRIPT = """\
on run argv
    set theTitle to item 1 of argv
    set theMessage to item 2 of argv
    set theSubtitle to item 3 of argv
    if theSubtitle is "" then
        display notification theMessage with title theTitle
    else
        display notification theMessage with title theTitle subtitle theSubtitle
    end if
end run
"""


# Windows: a toast through the WinRT API, from Windows PowerShell 5.1 (which
# ships with every Windows 10/11). Same principle as the AppleScript above:
# the script is a FIXED string and the untrusted text never enters it. Title,
# subtitle and message arrive as environment variables and are assigned with
# `.InnerText`, which XML-escapes them — they are data, never markup or code.
# The AppUserModelID is PowerShell's own, which Windows already knows, so no
# shortcut or registration is needed for the toast to show.
_PS_APP_ID = r"{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe"
_TOAST_SCRIPT = r"""
$ErrorActionPreference = 'Stop'
[void][Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
[void][Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime]
$xml = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText04)
$texts = $xml.GetElementsByTagName('text')
[void]$texts.Item(0).AppendChild($xml.CreateTextNode($env:JARVIS_TOAST_TITLE))
[void]$texts.Item(1).AppendChild($xml.CreateTextNode($env:JARVIS_TOAST_SUBTITLE))
[void]$texts.Item(2).AppendChild($xml.CreateTextNode($env:JARVIS_TOAST_MESSAGE))
$toast = [Windows.UI.Notifications.ToastNotification]::new($xml)
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($env:JARVIS_TOAST_APPID).Show($toast)
"""


async def _notify_windows(title: str, message: str, subtitle: str) -> bool:
    import os
    import subprocess
    env = dict(os.environ)
    env.update(JARVIS_TOAST_TITLE=title, JARVIS_TOAST_SUBTITLE=subtitle,
               JARVIS_TOAST_MESSAGE=message, JARVIS_TOAST_APPID=_PS_APP_ID)
    try:
        proc = await asyncio.create_subprocess_exec(
            "powershell.exe", "-NoProfile", "-NonInteractive",
            "-ExecutionPolicy", "Bypass", "-Command", "-",
            stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE, env=env,
            creationflags=subprocess.CREATE_NO_WINDOW)
    except OSError as e:
        log.warning(f"notifier: failed to spawn powershell: {e}")
        return False
    try:
        _, stderr = await asyncio.wait_for(
            proc.communicate(_TOAST_SCRIPT.encode("utf-8")),
            timeout=_TIMEOUT_SECONDS * 3)   # PowerShell starts slower than osascript
    except asyncio.TimeoutError:
        log.warning("notifier: powershell timed out, killing it")
        try:
            proc.kill()
            await proc.communicate()
        except Exception:
            pass
        return False
    if proc.returncode != 0:
        log.warning(f"notifier: powershell exited {proc.returncode}: "
                    f"{stderr.decode(errors='replace').strip()[:300]}")
        return False
    return True


def _truncate(text: str, limit: int) -> str:
    """Bound text length for a glanceable notification, marking any cut."""
    if len(text) <= limit:
        return text
    return text[: max(0, limit - 1)].rstrip() + "…"  # ellipsis


def available() -> bool:
    """Whether posting a notification is plausible right now.

    Cheap and side-effect free: macOS platform + `osascript` on PATH. This
    is a precondition check, not a delivery guarantee -- Notification
    Center settings, Focus/Do Not Disturb, or per-app permissions can still
    silently drop the notification even when this returns True.
    """
    if sys.platform == "win32":
        return shutil.which("powershell.exe") is not None
    return sys.platform == "darwin" and shutil.which("osascript") is not None


async def notify(title: str, message: str, *, subtitle: str = "") -> bool:
    """Post a macOS notification. Returns whether it was handed off successfully.

    This is a fallback path for when nobody is listening on the voice
    channel, so it must never raise: any failure (no macOS, no osascript,
    non-zero exit, timeout, spawn error) is logged as a warning and
    reported back as False. The `osascript` call runs as a subprocess so it
    never blocks the event loop, and is bounded by _TIMEOUT_SECONDS so a
    wedged process cannot hang the caller.
    """
    try:
        if not available():
            log.warning("notifier: notifications unavailable on this platform")
            return False

        safe_title = _truncate(str(title or ""), _TITLE_MAX)
        safe_message = _truncate(str(message or ""), _MESSAGE_MAX)
        safe_subtitle = _truncate(str(subtitle or ""), _SUBTITLE_MAX)

        if sys.platform == "win32":
            # Environment strings cannot carry NUL; nothing else needs care.
            return await _notify_windows(safe_title.replace("\0", ""),
                                         safe_message.replace("\0", ""),
                                         safe_subtitle.replace("\0", ""))

        try:
            proc = await asyncio.create_subprocess_exec(
                "osascript", "-", safe_title, safe_message, safe_subtitle,
                stdin=asyncio.subprocess.PIPE,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
        except OSError as e:
            log.warning(f"notifier: failed to spawn osascript: {e}")
            return False

        try:
            _, stderr = await asyncio.wait_for(
                proc.communicate(_NOTIFY_SCRIPT.encode("utf-8")),
                timeout=_TIMEOUT_SECONDS,
            )
        except asyncio.TimeoutError:
            log.warning("notifier: osascript timed out, killing it")
            try:
                proc.kill()
                await proc.communicate()
            except Exception:
                pass
            return False

        if proc.returncode != 0:
            log.warning(
                f"notifier: osascript exited {proc.returncode}: "
                f"{stderr.decode(errors='replace').strip()}"
            )
            return False

        return True
    except Exception as e:
        # Belt and suspenders: this path must never raise into the caller.
        log.warning(f"notifier: unexpected error posting notification: {e}")
        return False

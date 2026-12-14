"""The daily briefing: today's Google Calendar events, unread email and the weather.

WHY JARVIS HAS ITS OWN GOOGLE SIGN-IN. The brain reaches Google Calendar
through an MCP server, and that sign-in belongs to Claude Code: it lives in
Claude Code's credential store and is only usable from inside a `claude`
process. The briefing page is read by the server, not the brain, and nothing
outside the run pipeline is allowed to spawn Claude Code. So the page signs
in separately, read-only, with the same OAuth client the user already made.

THE SIGN-IN. OAuth 2.0 for installed apps: authorization code with PKCE and
a loopback redirect, which is what Google's "Desktop app" client type is for.
The redirect lands on Vite's dev server (plain HTTP on localhost:5173, which
Google accepts for loopback) and is proxied to the API like every other
`/api` path. Google only issues a refresh token with `access_type=offline`
and, on a re-consent, `prompt=consent`; both are always sent, so the page
stays signed in rather than lapsing after an hour.

THE STATE IS THE CSRF DEFENCE. The callback is a GET, which `web_auth`
cannot gate on Origin. What stops a forged callback is that it must carry a
`state` this process minted for a sign-in it started (a POST, which IS
gated), and each state works exactly once.

WHAT IS KEPT. The refresh token, in `<data>/google_calendar_token.json`.
`repo_read` walls off the whole data directory, so the brain's `read_file`
cannot reach it. Access tokens are kept in memory only.

Everything returned to the page (event titles, locations, calendar names) was
written by whoever sent the invite. The dashboard renders it with
textContent; nothing here is ever handed to the brain as trusted text.
"""

from __future__ import annotations

import base64
import hashlib
import json
import logging
import os
import secrets
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta
from email.utils import parseaddr
from pathlib import Path
from typing import Optional

import data_paths

log = logging.getLogger("jarvis.briefing")

CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.readonly"
# Headers and labels only: sender, subject, date, unread count. The page
# never needs a message body, so it never asks to read one.
GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.metadata"
SCOPES = (CALENDAR_SCOPE, GMAIL_SCOPE)
SCOPE = " ".join(SCOPES)
AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token"
REVOKE_ENDPOINT = "https://oauth2.googleapis.com/revoke"
CALENDAR_API = "https://www.googleapis.com/calendar/v3"
GMAIL_API = "https://gmail.googleapis.com/gmail/v1"
MAX_UNREAD_SHOWN = 10
DEFAULT_REDIRECT_URI = "http://localhost:5173/api/briefing/google/callback"

# A sign-in the user started and has not finished. Ten minutes is far longer
# than a consent screen takes and short enough that a leaked state is stale.
STATE_TTL_SECONDS = 600
MAX_PENDING = 8
HTTP_TIMEOUT = 10
MAX_EVENTS_PER_CALENDAR = 50


class NotConfigured(Exception):
    """No client ID / secret in the environment."""


class NotConnected(Exception):
    """Configured, but the user has not signed in (or Google revoked it)."""


class BriefingError(Exception):
    """Google answered, and the answer was a refusal. The message is for the user."""


# ── configuration ───────────────────────────────────────────────────────────

def client_config() -> Optional[tuple[str, str]]:
    cid = os.getenv("GOOGLE_CALENDAR_CLIENT_ID", "").strip()
    secret = os.getenv("GOOGLE_CALENDAR_CLIENT_SECRET", "").strip()
    return (cid, secret) if cid and secret else None


def redirect_uri() -> str:
    return os.getenv("JARVIS_BRIEFING_REDIRECT_URI", "").strip() or DEFAULT_REDIRECT_URI


def token_path() -> Path:
    return data_paths.data_dir() / "google_calendar_token.json"


def status() -> str:
    """`not_configured`, `not_connected` or `connected`."""
    if client_config() is None:
        return "not_configured"
    return "connected" if _load_refresh_token() else "not_connected"


def mail_status() -> str:
    """As `status`, plus `needs_reconnect`: signed in before email was part
    of the page, so the stored grant has no Gmail scope yet."""
    state = status()
    if state != "connected":
        return state
    return "connected" if GMAIL_SCOPE in granted_scopes() else "needs_reconnect"


# ── sign-in ─────────────────────────────────────────────────────────────────

_lock = threading.Lock()
_pending: dict[str, tuple[str, float]] = {}        # state -> (verifier, created)
_access: dict[str, float | str] = {}               # {"token": ..., "expires": ...}


def _b64url(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _prune_pending(now: float) -> None:
    for state in [s for s, (_, at) in _pending.items() if now - at > STATE_TTL_SECONDS]:
        del _pending[state]
    while len(_pending) >= MAX_PENDING:
        del _pending[min(_pending, key=lambda s: _pending[s][1])]


def begin_auth() -> str:
    """Mint a state and PKCE verifier, and return Google's consent URL."""
    config = client_config()
    if config is None:
        raise NotConfigured()
    verifier = _b64url(secrets.token_bytes(48))
    state = _b64url(secrets.token_bytes(24))
    now = time.time()
    with _lock:
        _prune_pending(now)
        _pending[state] = (verifier, now)
    params = {
        "client_id": config[0],
        "redirect_uri": redirect_uri(),
        "response_type": "code",
        "scope": SCOPE,
        "access_type": "offline",
        "prompt": "consent",
        "include_granted_scopes": "false",
        "state": state,
        "code_challenge": _b64url(hashlib.sha256(verifier.encode("ascii")).digest()),
        "code_challenge_method": "S256",
    }
    return f"{AUTH_ENDPOINT}?{urllib.parse.urlencode(params)}"


def _take_state(state: str) -> Optional[str]:
    """The verifier for `state`, consumed. None if unknown, used or stale."""
    with _lock:
        entry = _pending.pop(state, None)
    if entry is None or time.time() - entry[1] > STATE_TTL_SECONDS:
        return None
    return entry[0]


def finish_auth(state: str, code: str) -> None:
    """Exchange the code for a refresh token and keep it. Blocking."""
    verifier = _take_state(state or "")
    if verifier is None:
        raise BriefingError("That sign-in link has expired or was already used. "
                            "Start again from the Briefing tab.")
    config = client_config()
    if config is None:
        raise NotConfigured()
    body = _post_form(TOKEN_ENDPOINT, {
        "code": code,
        "client_id": config[0],
        "client_secret": config[1],
        "redirect_uri": redirect_uri(),
        "grant_type": "authorization_code",
        "code_verifier": verifier,
    })
    refresh = body.get("refresh_token")
    if not isinstance(refresh, str) or not refresh:
        raise BriefingError("Google did not return a refresh token, so the page "
                            "could not stay signed in. Try connecting again.")
    granted = body.get("scope") if isinstance(body.get("scope"), str) else SCOPE
    _save_refresh_token(refresh, granted)
    _remember_access(body)


def disconnect() -> None:
    """Forget the sign-in, and ask Google to revoke it. Never raises."""
    refresh = _load_refresh_token()
    with _lock:
        _access.clear()
    try:
        token_path().unlink()
    except FileNotFoundError:
        pass
    except OSError as e:
        log.warning("briefing: could not delete the Google token: %s", e)
    if refresh:
        try:
            _post_form(REVOKE_ENDPOINT, {"token": refresh})
        except Exception as e:                      # revocation is best effort
            log.info("briefing: Google revoke failed (%s); the local copy is gone", e)


# ── token storage ───────────────────────────────────────────────────────────

def _read_token_file() -> dict:
    try:
        body = json.loads(token_path().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return body if isinstance(body, dict) else {}


def _load_refresh_token() -> Optional[str]:
    value = _read_token_file().get("refresh_token")
    return value if isinstance(value, str) and value else None


def granted_scopes() -> set[str]:
    """What the stored sign-in was actually granted. Google may grant less
    than was asked (the user can untick a box), so this is read back from
    the token response rather than assumed."""
    value = _read_token_file().get("scope")
    return set(value.split()) if isinstance(value, str) else set()


def _save_refresh_token(refresh: str, granted: str = SCOPE) -> None:
    path = token_path()
    text = json.dumps({"refresh_token": refresh, "scope": granted,
                       "saved_at": time.time()}, indent=2) + "\n"
    if not data_paths._write_atomically(path, text):
        raise BriefingError("Signed in, but the token could not be saved to disk.")
    try:
        path.chmod(0o600)
    except OSError:                                 # pragma: no cover
        pass


def _remember_access(body: dict) -> None:
    token = body.get("access_token")
    if isinstance(token, str) and token:
        expires_in = body.get("expires_in")
        ttl = float(expires_in) if isinstance(expires_in, (int, float)) else 3000.0
        with _lock:
            _access["token"] = token
            _access["expires"] = time.time() + ttl - 60


def _access_token() -> str:
    with _lock:
        token, expires = _access.get("token"), _access.get("expires", 0.0)
    if isinstance(token, str) and time.time() < float(expires):
        return token
    config = client_config()
    if config is None:
        raise NotConfigured()
    refresh = _load_refresh_token()
    if not refresh:
        raise NotConnected()
    try:
        body = _post_form(TOKEN_ENDPOINT, {
            "client_id": config[0],
            "client_secret": config[1],
            "refresh_token": refresh,
            "grant_type": "refresh_token",
        })
    except BriefingError as e:
        if "invalid_grant" in str(e):
            # Revoked, expired (unverified apps' tokens last 7 days) or the
            # password changed: the stored token is dead, so stop pretending.
            disconnect()
            raise NotConnected() from e
        raise
    _remember_access(body)
    with _lock:
        return str(_access["token"])


# ── HTTP ────────────────────────────────────────────────────────────────────

def _read_json(req: urllib.request.Request) -> dict:
    try:
        with urllib.request.urlopen(req, timeout=HTTP_TIMEOUT) as resp:
            return json.loads(resp.read().decode("utf-8") or "{}")
    except urllib.error.HTTPError as e:
        try:
            detail = json.loads(e.read().decode("utf-8", "replace"))
        except ValueError:
            detail = {}
        err = detail.get("error") if isinstance(detail, dict) else None
        if isinstance(err, dict):
            reason = str(err.get("message") or err.get("status") or e.code)
        else:
            reason = str(err or e.code)
            desc = detail.get("error_description") if isinstance(detail, dict) else None
            if desc:
                reason = f"{reason}: {desc}"
        raise BriefingError(f"Google said {reason}") from None
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        raise BriefingError(f"Could not reach Google ({e})") from None


def _post_form(url: str, fields: dict) -> dict:
    data = urllib.parse.urlencode(fields).encode("ascii")
    req = urllib.request.Request(url, data=data, method="POST", headers={
        "Content-Type": "application/x-www-form-urlencoded"})
    return _read_json(req)


def _get(path: str, params: dict, base: str = CALENDAR_API) -> dict:
    url = f"{base}{path}?{urllib.parse.urlencode(params, doseq=True)}"
    req = urllib.request.Request(url, headers={
        "Authorization": f"Bearer {_access_token()}"})
    return _read_json(req)


# ── events ──────────────────────────────────────────────────────────────────

def _day_bounds(now: datetime) -> tuple[datetime, datetime]:
    """Local midnight to local midnight, as aware datetimes."""
    local = now.astimezone()
    start = local.replace(hour=0, minute=0, second=0, microsecond=0)
    return start, start + timedelta(days=1)


def _declined(event: dict) -> bool:
    for person in event.get("attendees") or []:
        if isinstance(person, dict) and person.get("self"):
            return person.get("responseStatus") == "declined"
    return False


def normalize_event(event: dict, calendar: dict) -> Optional[dict]:
    """One Google event as the page draws it, or None if it should not show."""
    if not isinstance(event, dict) or event.get("status") == "cancelled" or _declined(event):
        return None
    start, end = event.get("start") or {}, event.get("end") or {}
    all_day = "date" in start and "dateTime" not in start
    begins = start.get("date") if all_day else start.get("dateTime")
    if not isinstance(begins, str):
        return None
    ends = end.get("date") if all_day else end.get("dateTime")
    return {
        "title": str(event.get("summary") or "(no title)"),
        "start": begins,
        "end": ends if isinstance(ends, str) else None,
        "all_day": all_day,
        "location": str(event.get("location") or "") or None,
        "calendar": str(calendar.get("summaryOverride") or calendar.get("summary") or ""),
        "color": calendar.get("backgroundColor") if isinstance(
            calendar.get("backgroundColor"), str) else None,
        "link": event.get("htmlLink") if str(event.get("htmlLink", "")).startswith(
            "https://www.google.com/calendar/") else None,
    }


def _sort_key(item: dict) -> tuple:
    if item["all_day"]:
        return (0, item["start"], item["title"])
    try:
        stamp = datetime.fromisoformat(item["start"]).timestamp()
    except ValueError:
        stamp = 0.0
    return (1, stamp, item["title"])


def todays_events(now: Optional[datetime] = None) -> dict:
    """Every visible calendar's events for today. Blocking — call in a thread.

    Returns {"events": [...], "calendars": n, "errors": [...]}. One calendar
    failing does not hide the others; it is named in `errors`.
    """
    start, end = _day_bounds(now or datetime.now().astimezone())
    listing = _get("/users/me/calendarList", {"minAccessRole": "reader", "maxResults": 250})
    calendars = [c for c in listing.get("items") or []
                 if isinstance(c, dict) and (c.get("selected") or c.get("primary"))
                 and not c.get("hidden")]
    events: list[dict] = []
    errors: list[str] = []
    for cal in calendars:
        try:
            body = _get(f"/calendars/{urllib.parse.quote(str(cal.get('id', '')), safe='')}/events", {
                "timeMin": start.isoformat(),
                "timeMax": end.isoformat(),
                "singleEvents": "true",
                "orderBy": "startTime",
                "maxResults": MAX_EVENTS_PER_CALENDAR,
            })
        except BriefingError as e:
            errors.append(f"{cal.get('summary') or 'A calendar'}: {e}")
            continue
        for raw in body.get("items") or []:
            item = normalize_event(raw, cal)
            if item is not None:
                events.append(item)
    events.sort(key=_sort_key)
    return {"events": events, "calendars": len(calendars), "errors": errors}


# ── email ───────────────────────────────────────────────────────────────────

def _header(message: dict, name: str) -> str:
    for h in (message.get("payload") or {}).get("headers") or []:
        if isinstance(h, dict) and str(h.get("name", "")).lower() == name.lower():
            return str(h.get("value") or "")
    return ""


def normalize_message(message: dict) -> Optional[dict]:
    """One unread email as the page draws it: who, what, when. No body."""
    if not isinstance(message, dict):
        return None
    msg_id = str(message.get("id") or "")
    if not msg_id.isalnum():
        return None
    name, addr = parseaddr(_header(message, "From"))
    try:
        received = int(message.get("internalDate")) / 1000.0
    except (TypeError, ValueError):
        received = None
    return {
        "from": name or addr or "(unknown sender)",
        "address": addr or None,
        "subject": _header(message, "Subject") or "(no subject)",
        "received": received,
        "link": f"https://mail.google.com/mail/u/0/#inbox/{msg_id}",
    }


def unread_mail() -> dict:
    """The inbox's unread count and its newest unread messages. Blocking.

    Raises NotConnected / BriefingError like the calendar does.
    """
    inbox = _get("/users/me/labels/INBOX", {}, base=GMAIL_API)
    unread = inbox.get("messagesUnread")
    listing = _get("/users/me/messages", {
        "labelIds": ["INBOX", "UNREAD"],
        "maxResults": MAX_UNREAD_SHOWN,
    }, base=GMAIL_API)
    messages: list[dict] = []
    for ref in listing.get("messages") or []:
        if not isinstance(ref, dict) or not str(ref.get("id", "")).isalnum():
            continue
        try:
            raw = _get(f"/users/me/messages/{ref['id']}", {
                "format": "metadata",
                "metadataHeaders": ["From", "Subject", "Date"],
            }, base=GMAIL_API)
        except BriefingError:
            continue                      # deleted since the listing; skip it
        item = normalize_message(raw)
        if item is not None:
            messages.append(item)
    messages.sort(key=lambda m: m["received"] or 0, reverse=True)
    return {"unread": unread if isinstance(unread, int) else None, "messages": messages}


# ── weather ─────────────────────────────────────────────────────────────────

# WMO weather interpretation codes, as Open-Meteo reports them.
_WMO = {
    0: "Clear", 1: "Mostly clear", 2: "Partly cloudy", 3: "Overcast",
    45: "Fog", 48: "Freezing fog",
    51: "Light drizzle", 53: "Drizzle", 55: "Heavy drizzle",
    56: "Freezing drizzle", 57: "Freezing drizzle",
    61: "Light rain", 63: "Rain", 65: "Heavy rain",
    66: "Freezing rain", 67: "Freezing rain",
    71: "Light snow", 73: "Snow", 75: "Heavy snow", 77: "Snow grains",
    80: "Light showers", 81: "Showers", 82: "Heavy showers",
    85: "Snow showers", 86: "Heavy snow showers",
    95: "Thunderstorm", 96: "Thunderstorm with hail", 99: "Thunderstorm with hail",
}


def describe_weather(code) -> str:
    try:
        return _WMO.get(int(code), "Unknown")
    except (TypeError, ValueError):
        return "Unknown"


def day_weather(location: dict, unit: str) -> Optional[dict]:
    """Now, the day's high/low and rain chance. Blocking. None on any failure."""
    unit = unit if unit in ("fahrenheit", "celsius") else "fahrenheit"
    params = {
        "latitude": location["latitude"],
        "longitude": location["longitude"],
        "current": "temperature_2m,weather_code",
        "daily": "temperature_2m_max,temperature_2m_min,weather_code,"
                 "precipitation_probability_max",
        "temperature_unit": unit,
        "timezone": "auto",
        "forecast_days": 1,
    }
    url = f"https://api.open-meteo.com/v1/forecast?{urllib.parse.urlencode(params)}"
    try:
        with urllib.request.urlopen(url, timeout=5) as resp:
            body = json.loads(resp.read())
    except Exception as e:
        log.debug("briefing: weather fetch failed: %s", e)
        return None
    current, daily = body.get("current") or {}, body.get("daily") or {}

    def first(key):
        values = daily.get(key)
        return values[0] if isinstance(values, list) and values else None

    temp = current.get("temperature_2m")
    if temp is None:
        return None
    return {
        "location": location.get("label") or "your area",
        "unit": "°F" if unit == "fahrenheit" else "°C",
        "now": temp,
        "condition": describe_weather(current.get("weather_code")),
        "high": first("temperature_2m_max"),
        "low": first("temperature_2m_min"),
        "rain_chance": first("precipitation_probability_max"),
        "day_condition": describe_weather(first("weather_code")),
    }

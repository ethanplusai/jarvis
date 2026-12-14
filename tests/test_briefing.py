"""The Briefing tab's backend: the read-only Google sign-in and today's events.

The sign-in's callback is a GET, which web_auth cannot gate on Origin, so
the one-use `state` is the whole CSRF defence: these tests pin that a state
is only ever honoured once, only if this process minted it, and that the
POST which mints one is itself Origin-gated. Google is never contacted —
`briefing._read_json` is the single HTTP seam and is replaced.
"""

import base64
import hashlib
import importlib
import json
import sys
import urllib.parse
from datetime import datetime, timezone
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).parent.parent))

ORIGIN = {"Origin": "http://localhost:5173"}


@pytest.fixture
def mod(monkeypatch, tmp_path):
    monkeypatch.setenv("JARVIS_DATA_DIR", str(tmp_path))
    monkeypatch.setenv("GOOGLE_CALENDAR_CLIENT_ID", "cid.apps.googleusercontent.com")
    monkeypatch.setenv("GOOGLE_CALENDAR_CLIENT_SECRET", "shh")
    import data_paths
    importlib.reload(data_paths)
    import briefing
    importlib.reload(briefing)
    return briefing


class FakeGoogle:
    """Answers `_read_json` by URL, and records every request."""

    def __init__(self):
        self.requests = []
        self.routes = {}

    def __call__(self, req):
        url = req.full_url
        body = req.data.decode() if req.data else ""
        self.requests.append((req.get_method(), url, body, dict(req.header_items())))
        for prefix, answer in self.routes.items():
            if url.startswith(prefix):
                return answer(url, body) if callable(answer) else answer
        raise AssertionError(f"unexpected request {url}")


@pytest.fixture
def google(mod, monkeypatch):
    fake = FakeGoogle()
    monkeypatch.setattr(mod, "_read_json", fake)
    return fake


def _state_and_challenge(url):
    q = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(url).query))
    return q["state"], q["code_challenge"], q


# ── sign-in ─────────────────────────────────────────────────────────────────

def test_consent_url_is_read_only_offline_and_pkce(mod):
    url = mod.begin_auth()
    assert url.startswith(mod.AUTH_ENDPOINT + "?")
    _, challenge, q = _state_and_challenge(url)
    assert q["scope"].split()[0] == "https://www.googleapis.com/auth/calendar.readonly"
    assert all(s.endswith((".readonly", ".metadata")) for s in q["scope"].split())
    assert q["access_type"] == "offline" and q["prompt"] == "consent"
    assert q["code_challenge_method"] == "S256" and len(challenge) == 43
    assert q["redirect_uri"] == "http://localhost:5173/api/briefing/google/callback"
    assert "client_secret" not in q


def test_unconfigured_refuses_to_start(mod, monkeypatch):
    monkeypatch.delenv("GOOGLE_CALENDAR_CLIENT_SECRET")
    assert mod.status() == "not_configured"
    with pytest.raises(mod.NotConfigured):
        mod.begin_auth()


def test_finish_exchanges_with_the_matching_verifier_and_keeps_the_token(mod, google):
    state, challenge, _ = _state_and_challenge(mod.begin_auth())
    google.routes[mod.TOKEN_ENDPOINT] = {
        "access_token": "at", "expires_in": 3599, "refresh_token": "rt"}
    mod.finish_auth(state, "the-code")

    _, _, body, _ = google.requests[0]
    sent = dict(urllib.parse.parse_qsl(body))
    assert sent["code"] == "the-code" and sent["grant_type"] == "authorization_code"
    digest = hashlib.sha256(sent["code_verifier"].encode()).digest()
    assert base64.urlsafe_b64encode(digest).rstrip(b"=").decode() == challenge
    assert json.loads(mod.token_path().read_text())["refresh_token"] == "rt"
    assert mod.status() == "connected"


def test_a_state_works_once(mod, google):
    state, _, _ = _state_and_challenge(mod.begin_auth())
    google.routes[mod.TOKEN_ENDPOINT] = {"access_token": "at", "refresh_token": "rt"}
    mod.finish_auth(state, "c")
    with pytest.raises(mod.BriefingError):
        mod.finish_auth(state, "c")
    assert len(google.requests) == 1


def test_an_unminted_state_never_reaches_google(mod, google):
    with pytest.raises(mod.BriefingError):
        mod.finish_auth("made-up", "c")
    assert google.requests == []


def test_a_stale_state_is_refused(mod, google, monkeypatch):
    state, _, _ = _state_and_challenge(mod.begin_auth())
    real = mod.time.time
    monkeypatch.setattr(mod.time, "time", lambda: real() + mod.STATE_TTL_SECONDS + 1)
    with pytest.raises(mod.BriefingError):
        mod.finish_auth(state, "c")
    assert google.requests == []


def test_no_refresh_token_is_a_failure_not_a_half_sign_in(mod, google):
    state, _, _ = _state_and_challenge(mod.begin_auth())
    google.routes[mod.TOKEN_ENDPOINT] = {"access_token": "at"}
    with pytest.raises(mod.BriefingError):
        mod.finish_auth(state, "c")
    assert mod.status() == "not_connected"


def test_pending_sign_ins_are_bounded(mod):
    for _ in range(mod.MAX_PENDING * 3):
        mod.begin_auth()
    assert len(mod._pending) <= mod.MAX_PENDING


def test_a_revoked_token_disconnects(mod, google):
    mod._save_refresh_token("rt")
    google.routes[mod.TOKEN_ENDPOINT] = lambda url, body: (_ for _ in ()).throw(
        mod.BriefingError("Google said invalid_grant: Token has been expired or revoked."))
    google.routes[mod.REVOKE_ENDPOINT] = {}
    with pytest.raises(mod.NotConnected):
        mod.todays_events()
    assert not mod.token_path().exists()
    assert mod.status() == "not_connected"


# ── events ──────────────────────────────────────────────────────────────────

CAL = {"id": "me@example.com", "summary": "Me", "primary": True,
       "selected": True, "backgroundColor": "#9fe1e7"}


def test_normalize_skips_cancelled_and_declined(mod):
    assert mod.normalize_event({"status": "cancelled", "start": {"dateTime": "x"}}, CAL) is None
    declined = {"start": {"dateTime": "2026-12-11T09:00:00Z"},
                "attendees": [{"self": True, "responseStatus": "declined"}]}
    assert mod.normalize_event(declined, CAL) is None


def test_normalize_all_day_and_untitled(mod):
    item = mod.normalize_event({"start": {"date": "2026-12-11"},
                                "end": {"date": "2026-12-12"}}, CAL)
    assert item["all_day"] is True and item["title"] == "(no title)"
    assert item["calendar"] == "Me" and item["color"] == "#9fe1e7"


def test_only_google_calendar_links_are_passed_on(mod):
    good = mod.normalize_event({"start": {"date": "2026-12-11"},
                                "htmlLink": "https://www.google.com/calendar/event?eid=x"}, CAL)
    bad = mod.normalize_event({"start": {"date": "2026-12-11"},
                               "htmlLink": "javascript:alert(1)"}, CAL)
    assert good["link"].startswith("https://www.google.com/calendar/")
    assert bad["link"] is None


def test_todays_events_merges_calendars_all_day_first(mod, google):
    mod._save_refresh_token("rt")
    google.routes[mod.TOKEN_ENDPOINT] = {"access_token": "at", "expires_in": 3600}
    google.routes[f"{mod.CALENDAR_API}/users/me/calendarList"] = {"items": [
        CAL,
        {"id": "work", "summary": "Work", "selected": True},
        {"id": "hidden", "summary": "Hidden", "selected": False},
    ]}

    def events(url, _body):
        if "/calendars/work/" in url:
            return {"items": [{"summary": "Standup", "start": {"dateTime": "2026-12-11T09:00:00Z"},
                               "end": {"dateTime": "2026-12-11T09:15:00Z"}}]}
        return {"items": [
            {"summary": "Lunch", "start": {"dateTime": "2026-12-11T12:00:00Z"}},
            {"summary": "Holiday", "start": {"date": "2026-12-11"}},
        ]}
    google.routes[f"{mod.CALENDAR_API}/calendars/"] = events

    out = mod.todays_events(datetime(2026, 12, 11, 8, 0, tzinfo=timezone.utc))
    assert [e["title"] for e in out["events"]] == ["Holiday", "Standup", "Lunch"]
    assert out["calendars"] == 2 and out["errors"] == []
    calendar_calls = [r for r in google.requests if "/calendars/" in r[1]]
    assert len(calendar_calls) == 2
    assert all(r[3].get("Authorization") == "Bearer at" for r in calendar_calls)


def test_one_failing_calendar_does_not_hide_the_rest(mod, google):
    mod._save_refresh_token("rt")
    google.routes[mod.TOKEN_ENDPOINT] = {"access_token": "at", "expires_in": 3600}
    google.routes[f"{mod.CALENDAR_API}/users/me/calendarList"] = {"items": [
        CAL, {"id": "broken", "summary": "Broken", "selected": True}]}

    def events(url, _body):
        if "/calendars/broken/" in url:
            raise mod.BriefingError("Google said Not Found")
        return {"items": [{"summary": "Gym", "start": {"date": "2026-12-11"}}]}
    google.routes[f"{mod.CALENDAR_API}/calendars/"] = events

    out = mod.todays_events()
    assert [e["title"] for e in out["events"]] == ["Gym"]
    assert out["errors"] == ["Broken: Google said Not Found"]


def test_weather_codes_are_described(mod):
    assert mod.describe_weather(0) == "Clear"
    assert mod.describe_weather("63") == "Rain"
    assert mod.describe_weather(None) == "Unknown"


# ── the API ─────────────────────────────────────────────────────────────────

@pytest.fixture
def client(mod, monkeypatch):
    import run_store
    importlib.reload(run_store)
    import server
    importlib.reload(server)
    monkeypatch.setattr(server, "_briefing_weather", lambda: None)
    run_store.init_db()
    with TestClient(server.app) as c:
        yield c, server


def test_api_reports_not_connected_without_a_500(client):
    c, _ = client
    body = c.get("/api/briefing").json()
    assert body["calendar"]["status"] == "not_connected"
    assert body["weather"] is None


def test_connect_needs_jarvis_own_origin(client):
    c, server = client
    assert c.post("/api/briefing/google/connect").status_code == 403
    assert c.post("/api/briefing/google/connect",
                  headers={"Origin": "http://evil.example"}).status_code == 403
    res = c.post("/api/briefing/google/connect", headers=ORIGIN)
    assert res.status_code == 200
    assert res.json()["auth_url"].startswith(server.briefing.AUTH_ENDPOINT)


def test_callback_with_a_forged_state_connects_nothing(client):
    c, server = client
    res = c.get("/api/briefing/google/callback?state=forged&code=x", follow_redirects=False)
    assert res.status_code == 400
    assert res.headers["content-type"].startswith("text/plain")
    assert server.briefing.status() == "not_connected"


def test_callback_success_returns_to_the_briefing_tab(client, monkeypatch):
    c, server = client
    monkeypatch.setattr(server.briefing, "_read_json",
                        lambda req: {"access_token": "at", "refresh_token": "rt"})
    url = c.post("/api/briefing/google/connect", headers=ORIGIN).json()["auth_url"]
    state, _, _ = _state_and_challenge(url)
    res = c.get(f"/api/briefing/google/callback?state={state}&code=x", follow_redirects=False)
    assert res.status_code == 303 and res.headers["location"] == "/dashboard#briefing"
    assert server.briefing.status() == "connected"


def test_a_refusal_at_google_burns_the_state(client):
    c, server = client
    url = c.post("/api/briefing/google/connect", headers=ORIGIN).json()["auth_url"]
    state, _, _ = _state_and_challenge(url)
    res = c.get(f"/api/briefing/google/callback?state={state}&error=access_denied")
    assert res.status_code == 400
    assert state not in server.briefing._pending


def test_disconnect_is_origin_gated_and_forgets(client, monkeypatch):
    c, server = client
    server.briefing._save_refresh_token("rt")
    monkeypatch.setattr(server.briefing, "_read_json", lambda req: {})
    assert c.post("/api/briefing/google/disconnect").status_code == 403
    assert server.briefing.status() == "connected"
    assert c.post("/api/briefing/google/disconnect", headers=ORIGIN).json() == {
        "status": "not_connected"}


# ── email ───────────────────────────────────────────────────────────────────

def test_consent_asks_for_mail_headers_only(mod):
    _, _, q = _state_and_challenge(mod.begin_auth())
    scopes = set(q["scope"].split())
    assert scopes == {"https://www.googleapis.com/auth/calendar.readonly",
                      "https://www.googleapis.com/auth/gmail.metadata"}


def test_an_old_calendar_only_sign_in_needs_reconnect_for_mail(mod):
    mod._save_refresh_token("rt", mod.CALENDAR_SCOPE)
    assert mod.status() == "connected"
    assert mod.mail_status() == "needs_reconnect"
    mod._save_refresh_token("rt", mod.SCOPE)
    assert mod.mail_status() == "connected"


def test_the_granted_scope_is_what_google_said_not_what_we_asked(mod, google):
    state, _, _ = _state_and_challenge(mod.begin_auth())
    google.routes[mod.TOKEN_ENDPOINT] = {
        "access_token": "at", "refresh_token": "rt", "scope": mod.CALENDAR_SCOPE}
    mod.finish_auth(state, "c")
    assert mod.status() == "connected"
    assert mod.mail_status() == "needs_reconnect"


def _msg(mid, sender, subject, ms):
    return {"id": mid, "internalDate": str(ms), "payload": {"headers": [
        {"name": "From", "value": sender}, {"name": "Subject", "value": subject}]}}


def test_unread_mail_lists_newest_first_with_headers_only(mod, google):
    mod._save_refresh_token("rt")
    google.routes[mod.TOKEN_ENDPOINT] = {"access_token": "at", "expires_in": 3600}
    google.routes[f"{mod.GMAIL_API}/users/me/labels/INBOX"] = {"messagesUnread": 42}
    google.routes[f"{mod.GMAIL_API}/users/me/messages?"] = {"messages": [
        {"id": "a1"}, {"id": "b2"}, {"id": "../evil"}]}
    bodies = {
        "a1": _msg("a1", "Ann <ann@example.com>", "Older", 1_000_000),
        "b2": _msg("b2", "bob@example.com", "", 2_000_000),
    }
    google.routes[f"{mod.GMAIL_API}/users/me/messages/"] = (
        lambda url, _b: bodies[url.split("/messages/")[1].split("?")[0]])

    out = mod.unread_mail()
    assert out["unread"] == 42
    assert [(m["from"], m["subject"]) for m in out["messages"]] == [
        ("bob@example.com", "(no subject)"), ("Ann", "Older")]
    assert out["messages"][1]["link"] == "https://mail.google.com/mail/u/0/#inbox/a1"
    listing = next(r[1] for r in google.requests if "/messages?" in r[1])
    assert "labelIds=INBOX" in listing and "labelIds=UNREAD" in listing
    fetched = [r[1] for r in google.requests if "/messages/" in r[1]]
    assert len(fetched) == 2, "a non-alphanumeric id must never be fetched"
    assert all("format=metadata" in u for u in fetched)


def test_api_serves_mail_beside_calendar(client, monkeypatch):
    c, server = client
    server.briefing._save_refresh_token("rt", server.briefing.SCOPE)
    monkeypatch.setattr(server.briefing, "todays_events",
                        lambda: {"events": [], "calendars": 1, "errors": []})
    monkeypatch.setattr(server.briefing, "unread_mail",
                        lambda: {"unread": 3, "messages": []})
    body = c.get("/api/briefing").json()
    assert body["calendar"]["status"] == "connected"
    assert body["mail"] == {"status": "connected", "errors": [], "unread": 3, "messages": []}


def test_a_mail_failure_does_not_blank_the_calendar(client, monkeypatch):
    c, server = client
    server.briefing._save_refresh_token("rt", server.briefing.SCOPE)
    monkeypatch.setattr(server.briefing, "todays_events",
                        lambda: {"events": [], "calendars": 1, "errors": []})

    def boom():
        raise server.briefing.BriefingError("Google said Gmail API has not been used")
    monkeypatch.setattr(server.briefing, "unread_mail", boom)
    body = c.get("/api/briefing").json()
    assert body["calendar"]["status"] == "connected"
    assert body["mail"]["status"] == "error"

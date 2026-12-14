/**
 * The Briefing view: the day at a glance. Today's Google Calendar events,
 * unread email, the weather, and whether any Claude Code session is waiting
 * on you.
 *
 * THREE SOURCES, EACH ALLOWED TO BE MISSING. `/api/briefing` carries the
 * weather and the calendar (which fail independently of each other), and the
 * sessions come from `/api/sessions`, the same feed the Sessions tab uses.
 * A panel that has nothing says so in words rather than drawing an empty
 * frame that looks like "nothing today".
 *
 * Event titles, locations and calendar names were written by whoever sent
 * the invite, and session text by a model: all of it goes through
 * textContent. The one value used as style — a calendar's colour — is
 * checked to be a plain hex colour before it is applied.
 */
import {
  getBriefing, listSessions, getStats, connectGoogleCalendar, disconnectGoogleCalendar,
  type Briefing, type BriefingEvent, type BriefingMessage, type RunStats, type SessionsSnapshot,
} from "./api";
import { el, panel, row, pill, readout, emptyState, button, stack, type Tone } from "./ui";

/** How often an open Briefing tab re-reads everything. */
const REFRESH_MS = 5 * 60_000;
const HEX_COLOR = /^#[0-9a-f]{6}$/i;
/** The only links an email row may open: Gmail's own message URLs. */
const GMAIL_LINK = /^https:\/\/mail\.google\.com\/mail\/u\/0\/#inbox\/[A-Za-z0-9]+$/;

let root: HTMLElement | null = null;
let data: Briefing | null = null;
let sessions: SessionsSnapshot | null = null;
let stats: RunStats | null = null;
let loadError = "";
let busy = false;
let timer: number | undefined;

// ── formatting ──────────────────────────────────────────────────────────────

function greeting(now: Date): string {
  const h = now.getHours();
  if (h < 5) return "Good evening";
  if (h < 12) return "Good morning";
  if (h < 18) return "Good afternoon";
  return "Good evening";
}

/** "9:00am" — the clock a person says out loud. */
function fmtTime(d: Date): string {
  return d
    .toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
    .replace(/\s?([AaPp])\.?[Mm]\.?$/, (_m, half: string) => `${half.toLowerCase()}m`);
}

function fmtIn(minutes: number): string {
  if (minutes < 1) return "now";
  if (minutes < 60) return `in ${Math.round(minutes)}m`;
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return m ? `in ${h}h ${m}m` : `in ${h}h`;
}

function fmtTemp(value: number | null, unit: string): string {
  return value === null || !Number.isFinite(value) ? "—" : `${Math.round(value)}${unit}`;
}

// ── panels ──────────────────────────────────────────────────────────────────

function headerPanel(now: Date): HTMLElement {
  const p = panel(`${greeting(now)}.`, {
    meta: now.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" }),
  });
  const line = el("div", "briefing-line");
  const parts: string[] = [];
  const cal = data?.calendar;
  if (cal?.status === "connected") {
    const timed = cal.events.filter((e) => !e.all_day);
    const left = timed.filter((e) => new Date(e.start) > now).length;
    parts.push(cal.events.length === 0
      ? "Nothing on your calendar today."
      : `${cal.events.length} on your calendar today, ${left} still to come.`);
  }
  const mail = data?.mail;
  if (mail?.status === "connected" && mail.unread !== null) {
    parts.push(mail.unread === 0
      ? "Inbox zero."
      : `${mail.unread} unread ${mail.unread === 1 ? "email" : "emails"}.`);
  }
  const waiting = sessions?.sessions.filter((s) => s.state === "needs_you").length ?? 0;
  if (sessions) {
    parts.push(waiting === 0
      ? "No Claude session is waiting on you."
      : `${waiting} Claude ${waiting === 1 ? "session is" : "sessions are"} waiting on you.`);
  }
  line.textContent = parts.join(" ") || "Reading the day…";
  p.body.append(line);

  const foot = el("div", "briefing-foot");
  const updated = data
    ? `Updated ${fmtTime(new Date(data.generated_at * 1000))}`
    : "";
  foot.append(el("span", "briefing-updated", loadError || updated));
  foot.append(button(busy ? "Refreshing…" : "Refresh", () => void refreshBriefing(), { quiet: true }));
  p.body.append(foot);
  return p.root;
}

function weatherPanel(): HTMLElement {
  const w = data?.weather;
  const p = panel("Weather", { meta: w?.location ?? "" });
  if (!data) {
    p.body.append(emptyState("Loading…", true));
    return p.root;
  }
  if (!w) {
    p.body.append(emptyState(
      "No weather right now. The forecast service or the location lookup did not answer.", true));
    return p.root;
  }
  const grid = el("div", "briefing-weather");
  grid.append(
    readout("Now", fmtTemp(w.now, w.unit), { size: "lg" }).root,
    readout("Sky", w.condition).root,
    readout("High / low", `${fmtTemp(w.high, w.unit)} / ${fmtTemp(w.low, w.unit)}`).root,
    readout("Rain", w.rain_chance === null ? "—" : `${w.rain_chance}%`,
      { tone: (w.rain_chance ?? 0) >= 50 ? "warn" : undefined }).root,
  );
  p.body.append(grid);
  if (w.day_condition && w.day_condition !== w.condition) {
    p.body.append(el("div", "briefing-note", `Later today: ${w.day_condition.toLowerCase()}.`));
  }
  return p.root;
}

function swatch(color: string | null): HTMLElement {
  const dot = el("span", "briefing-swatch");
  dot.setAttribute("aria-hidden", "true");
  if (color && HEX_COLOR.test(color)) dot.style.background = color;
  return dot;
}

function eventRow(e: BriefingEvent, now: Date, isNext: boolean): HTMLElement {
  const start = new Date(e.start);
  const end = e.end ? new Date(e.end) : null;
  const past = !e.all_day && end !== null && end <= now;
  const current = !e.all_day && start <= now && (end === null || end > now);
  const tone: Tone | undefined = current ? "accent" : isNext ? "ok" : undefined;
  const r = row({ tone, attn: current, dim: past });
  r.setLead(swatch(e.color));
  r.setTitle(e.title);
  const sub = [e.location, e.calendar].filter((x): x is string => !!x).join(" · ");
  r.setSub(sub);
  if (e.all_day) {
    r.addTrail(pill("all day", "dim", "ghost"));
  } else {
    r.addMeta(end ? `${fmtTime(start)} – ${fmtTime(end)}` : fmtTime(start), { strong: true });
    if (current) r.addTrail(pill("now", "accent"));
    else if (isNext) r.addTrail(pill(fmtIn((start.getTime() - now.getTime()) / 60_000), "ok"));
  }
  return r.root;
}

function connectButton(label: string): HTMLButtonElement {
  return button(label, () => {
    void connectGoogleCalendar()
      .then((url) => { window.location.assign(url); })
      .catch((err: unknown) => {
        loadError = err instanceof Error ? err.message : String(err);
        render();
      });
  }, { tone: "accent" });
}

function calendarPanel(now: Date): HTMLElement {
  const cal = data?.calendar;
  const p = panel("Today's calendar");
  if (!cal) {
    p.body.append(emptyState("Loading…", true));
    return p.root;
  }
  if (cal.status === "not_configured") {
    const box = stack(true);
    box.append(
      el("div", "briefing-note",
        "Google Calendar isn't set up for this page yet. Add GOOGLE_CALENDAR_CLIENT_ID and "
        + "GOOGLE_CALENDAR_CLIENT_SECRET to JARVIS's .env (the same Desktop OAuth client you "
        + "made for the Calendar connection), restart JARVIS, then connect here."),
    );
    p.body.append(box);
    return p.root;
  }
  if (cal.status === "not_connected") {
    const box = stack(true);
    box.append(
      el("div", "briefing-note",
        "Connect your Google account so this page can read today's events and your "
        + "unread email. Read-only: it sees your calendar, and the sender and subject of "
        + "emails (never their contents), and can never change either."),
      connectButton("Connect Google"),
    );
    p.body.append(box);
    return p.root;
  }
  if (cal.status === "error") {
    p.body.append(emptyState(cal.errors[0] ?? "Google Calendar did not answer.", true));
    return p.root;
  }

  p.setMeta(`${cal.calendars ?? 0} calendar${cal.calendars === 1 ? "" : "s"}`);
  if (cal.events.length === 0) {
    p.body.append(emptyState("Nothing on your calendar today.", true));
  } else {
    const next = cal.events.find((e) => !e.all_day && new Date(e.start) > now);
    const list = stack(true);
    for (const e of cal.events) list.append(eventRow(e, now, e === next));
    p.body.append(list);
  }
  for (const problem of cal.errors) {
    p.body.append(el("div", "briefing-note tone-warn", problem));
  }
  const foot = el("div", "briefing-foot");
  foot.append(button("Disconnect", () => {
    void disconnectGoogleCalendar().then(() => refreshBriefing());
  }, { quiet: true }));
  p.body.append(foot);
  return p.root;
}

/** "4:20pm" today, "Thu" this week, "12 Dec" before that. */
function fmtReceived(epochSec: number | null, now: Date): string {
  if (epochSec === null) return "";
  const d = new Date(epochSec * 1000);
  if (d.toDateString() === now.toDateString()) return fmtTime(d);
  if (now.getTime() - d.getTime() < 6 * 86_400_000) {
    return d.toLocaleDateString([], { weekday: "short" });
  }
  return d.toLocaleDateString([], { day: "numeric", month: "short" });
}

function messageRow(m: BriefingMessage, now: Date): HTMLElement {
  const link = GMAIL_LINK.test(m.link) ? m.link : null;
  const r = row(link ? {
    onOpen: () => { window.open(link, "_blank", "noopener"); },
    label: `Open email from ${m.from} in Gmail`,
  } : {});
  r.setTitle(m.from);
  r.setSub(m.subject);
  r.addMeta(fmtReceived(m.received, now));
  return r.root;
}

function mailPanel(now: Date): HTMLElement {
  const mail = data?.mail;
  const p = panel("Email");
  if (!mail) {
    p.body.append(emptyState("Loading…", true));
    return p.root;
  }
  if (mail.status === "not_configured" || mail.status === "not_connected") {
    // The calendar panel carries the setup words and the Connect button;
    // one Google sign-in covers both.
    p.body.append(emptyState("Connect Google (in the calendar panel) to see unread email here.", true));
    return p.root;
  }
  if (mail.status === "needs_reconnect") {
    const box = stack(true);
    box.append(
      el("div", "briefing-note",
        "Your Google sign-in predates email on this page. Reconnect once to add "
        + "read-only access to senders and subjects (never message bodies)."),
      connectButton("Reconnect Google"),
    );
    p.body.append(box);
    return p.root;
  }
  if (mail.status === "error") {
    p.body.append(emptyState(mail.errors[0] ?? "Gmail did not answer.", true));
    return p.root;
  }
  if (mail.unread !== null) p.setMeta(`${mail.unread} unread`);
  if (mail.messages.length === 0) {
    p.body.append(emptyState("No unread email in your inbox.", true));
  } else {
    const list = stack(true);
    for (const m of mail.messages) list.append(messageRow(m, now));
    p.body.append(list);
    if (mail.unread !== null && mail.unread > mail.messages.length) {
      p.body.append(el("div", "briefing-note",
        `Showing the newest ${mail.messages.length}.`));
    }
  }
  return p.root;
}

function claudePanel(): HTMLElement {
  const p = panel("Claude");
  if (!sessions) {
    p.body.append(emptyState("Loading…", true));
    return p.root;
  }
  const live = sessions.sessions.filter((s) => s.state !== "gone");
  const waiting = live.filter((s) => s.state === "needs_you");
  const working = live.filter((s) => s.state === "working").length;
  const grid = el("div", "briefing-weather");
  grid.append(
    readout("Waiting on you", String(waiting.length), { tone: waiting.length ? "warn" : undefined }).root,
    readout("Working", String(working)).root,
    readout("Sessions open", String(live.length)).root,
    readout("Runs today", stats ? String(stats.total_runs) : "—").root,
  );
  p.body.append(grid);
  if (waiting.length) {
    const list = stack(true);
    for (const s of waiting) {
      const r = row({ tone: "warn", attn: true });
      r.setTitle(s.voice_name || s.project);
      r.setSub(s.needs ?? "needs you");
      list.append(r.root);
    }
    p.body.append(list);
    p.body.append(el("div", "briefing-note", "Open the Sessions tab to answer them."));
  }
  return p.root;
}

// ── lifecycle ───────────────────────────────────────────────────────────────

function render(): void {
  if (!root) return;
  const now = new Date();
  const cols = el("div", "briefing-cols");
  const left = stack();
  left.append(calendarPanel(now), mailPanel(now));
  const right = stack();
  right.append(weatherPanel(), claudePanel());
  cols.append(left, right);
  root.replaceChildren(headerPanel(now), cols);
}

export async function refreshBriefing(): Promise<void> {
  if (busy) return;
  busy = true;
  render();
  const [b, s, st] = await Promise.allSettled([getBriefing(), listSessions(), getStats("day")]);
  if (b.status === "fulfilled") { data = b.value; loadError = ""; }
  else loadError = "Could not reach JARVIS for the briefing.";
  if (s.status === "fulfilled") sessions = s.value;
  if (st.status === "fulfilled") stats = st.value;
  busy = false;
  render();
}

export function initBriefing(): void {
  root = document.getElementById("briefing-view");
  if (!root) return;
  render();
  void refreshBriefing();
  if (timer === undefined) {
    timer = window.setInterval(() => {
      if (root && !root.hidden) void refreshBriefing();
    }, REFRESH_MS);
  }
}

/**
 * JARVIS — Chat mirror + abilities panel.
 *
 * A popout panel over the orb that mirrors the brain's conversation as it
 * happens (what was heard, what he answered, which tools he used, and what
 * the wake word ignored), lets the user type to him, and lists the systems
 * and tools he can use. Everything is built with createElement/textContent:
 * the text is model- and microphone-written and is never parsed as HTML.
 */

import type { JarvisSocket } from "./ws";

interface ChatEntry {
  role: string; // user | jarvis | tool | ignored | system
  text: string;
  ts: number;
}

interface AbilitiesResponse {
  systems: { name: string; detail: string }[];
  groups: { group: string; tools: string[] }[];
  tool_count: number;
}

const ROLE_LABEL: Record<string, string> = {
  user: "You",
  jarvis: "JARVIS",
  tool: "Tools used",
  ignored: "Heard (no wake word)",
  system: "System",
};

let panel: HTMLElement | null = null;
let listEl: HTMLElement | null = null;
let abilitiesEl: HTMLElement | null = null;
let socketRef: JarvisSocket | null = null;
let open = false;
const seen = new Set<string>();

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function key(e: ChatEntry): string {
  return `${e.ts}|${e.role}|${e.text.slice(0, 40)}`;
}

function addEntry(e: ChatEntry) {
  if (!listEl) return;
  const k = key(e);
  if (seen.has(k)) return;
  seen.add(k);
  const row = el("div", `chat-row chat-${e.role}`);
  const head = el("div", "chat-head");
  head.appendChild(el("span", "chat-role", ROLE_LABEL[e.role] ?? e.role));
  head.appendChild(el("span", "chat-time", new Date(e.ts * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })));
  row.appendChild(head);
  row.appendChild(el("div", "chat-text", e.text));
  const stick = listEl.scrollHeight - listEl.scrollTop - listEl.clientHeight < 60;
  listEl.appendChild(row);
  if (stick) listEl.scrollTop = listEl.scrollHeight;
}

async function loadHistory() {
  try {
    const res = await fetch("/api/chat/history");
    const data = (await res.json()) as { entries: ChatEntry[] };
    for (const e of data.entries) addEntry(e);
    if (listEl) listEl.scrollTop = listEl.scrollHeight;
  } catch (err) {
    console.error("[chat] history failed", err);
  }
}

async function loadAbilities() {
  if (!abilitiesEl) return;
  abilitiesEl.replaceChildren(el("div", "chat-muted", "Loading…"));
  try {
    const res = await fetch("/api/abilities");
    const data = (await res.json()) as AbilitiesResponse;
    const frag = document.createDocumentFragment();
    frag.appendChild(el("h4", "abil-title", "Systems"));
    for (const s of data.systems) {
      const row = el("div", "abil-system");
      row.appendChild(el("span", "abil-name", s.name));
      row.appendChild(el("span", "abil-detail", s.detail));
      frag.appendChild(row);
    }
    frag.appendChild(el("h4", "abil-title", `Tools (${data.tool_count})`));
    if (!data.groups.length) frag.appendChild(el("div", "chat-muted", "The brain has not reported its tools yet."));
    for (const g of data.groups) {
      const det = el("details", "abil-group");
      det.appendChild(el("summary", undefined, `${g.group} — ${g.tools.length}`));
      const ul = el("ul");
      for (const t of g.tools) ul.appendChild(el("li", undefined, t));
      det.appendChild(ul);
      frag.appendChild(det);
    }
    abilitiesEl.replaceChildren(frag);
  } catch (err) {
    abilitiesEl.replaceChildren(el("div", "chat-muted", "Could not load abilities."));
  }
}

function showTab(which: "chat" | "abilities") {
  panel?.querySelectorAll(".chat-tab").forEach((b) => b.classList.toggle("active", (b as HTMLElement).dataset.tab === which));
  const chatPane = panel?.querySelector(".chat-pane") as HTMLElement | null;
  if (chatPane) chatPane.style.display = which === "chat" ? "flex" : "none";
  if (abilitiesEl) abilitiesEl.style.display = which === "abilities" ? "block" : "none";
  if (which === "abilities") loadAbilities();
}

function build(): HTMLElement {
  const root = el("div", "chat-panel");
  root.id = "chat-panel";

  const header = el("div", "chat-header");
  const tabs = el("div", "chat-tabs");
  for (const [id, label] of [["chat", "Chat"], ["abilities", "Abilities"]] as const) {
    const b = el("button", "chat-tab", label);
    b.dataset.tab = id;
    b.addEventListener("click", () => showTab(id));
    tabs.appendChild(b);
  }
  header.appendChild(tabs);
  const close = el("button", "chat-close", "×");
  close.title = "Close";
  close.addEventListener("click", () => toggleChat(false));
  header.appendChild(close);
  root.appendChild(header);

  const pane = el("div", "chat-pane");
  listEl = el("div", "chat-list");
  pane.appendChild(listEl);
  const form = el("form", "chat-form");
  const input = el("input", "chat-input");
  input.placeholder = "Type to JARVIS (no wake word needed)…";
  input.maxLength = 4000;
  const send = el("button", "chat-send", "Send");
  send.type = "submit";
  form.appendChild(input);
  form.appendChild(send);
  form.addEventListener("submit", (ev) => {
    ev.preventDefault();
    const text = input.value.trim();
    if (!text || !socketRef) return;
    socketRef.send({ type: "typed", text });
    input.value = "";
  });
  // Typing must not reach the page's global shortcuts (Escape = hush, etc.)
  input.addEventListener("keydown", (ev) => ev.stopPropagation());
  pane.appendChild(form);
  root.appendChild(pane);

  abilitiesEl = el("div", "abil-pane");
  abilitiesEl.style.display = "none";
  root.appendChild(abilitiesEl);

  document.body.appendChild(root);
  return root;
}

export function toggleChat(force?: boolean) {
  if (!panel) {
    panel = build();
    showTab("chat");
    loadHistory();
  }
  open = force ?? !open;
  panel.classList.toggle("open", open);
  try { localStorage.setItem("jarvis-chat-open", open ? "1" : "0"); } catch { /* storage blocked */ }
}

export function initChat(socket: JarvisSocket) {
  socketRef = socket;
  const btn = el("button", "chat-toggle");
  btn.id = "btn-chat";
  btn.title = "Chat & abilities";
  btn.textContent = "💬";
  btn.addEventListener("click", (e) => { e.stopPropagation(); toggleChat(); });
  document.body.appendChild(btn);
  let wasOpen = false;
  try { wasOpen = localStorage.getItem("jarvis-chat-open") === "1"; } catch { /* storage blocked */ }
  if (wasOpen) toggleChat(true);
}

export function handleChatMessage(msg: Record<string, unknown>) {
  if (!panel) return; // history is fetched when the panel is first opened
  addEntry({ role: String(msg.role ?? "system"), text: String(msg.text ?? ""), ts: Number(msg.ts ?? Date.now() / 1000) });
}

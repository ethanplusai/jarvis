/**
 * JARVIS — Settings Panel
 *
 * Overlay panel for API keys, connection status, preferences, and system info.
 * Slides in from the right with glass-morphism styling.
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface StatusResponse {
  claude_code_installed: boolean;
  server_port: number;
  uptime_seconds: number;
  voice_engine?: string;
  env_keys_set: {
    fish_audio: boolean;
    fish_voice_id: boolean;
    user_name: string;
  };
}

interface VoiceOption {
  id: string;
  name: string;
  accent: string;
  gender: string;
}

interface VoiceEngine {
  id: string;
  label: string;
  available: boolean;
  voice: string;
  voices: VoiceOption[];
}

interface VoicesResponse {
  active_engine: string;
  chosen_engine: string;
  engines: VoiceEngine[];
}

interface PreferencesResponse {
  user_name: string;
  honorific: string;
  wake_word?: boolean;
  activity?: boolean;
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

let panelEl: HTMLElement | null = null;
let isOpen = false;
let isFirstTimeSetup = false;
let setupStep = 0; // 0=fish, 1=name, 2=done

// ---------------------------------------------------------------------------
// API helpers
// ---------------------------------------------------------------------------

async function apiGet<T>(url: string): Promise<T> {
  const res = await fetch(url);
  return res.json();
}

async function apiPost<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return res.json();
}

// ---------------------------------------------------------------------------
// Panel HTML
// ---------------------------------------------------------------------------

function buildPanelHTML(): string {
  return `
    <div class="settings-backdrop" id="settings-backdrop"></div>
    <div class="settings-panel" id="settings-panel-inner">
      <div class="settings-header">
        <h2>Settings</h2>
        <button class="settings-close" id="settings-close">&times;</button>
      </div>

      <div class="settings-welcome" id="settings-welcome" style="display:none">
        <p>Welcome to JARVIS. Let's get you set up.</p>
      </div>

      <div class="settings-body">

        <!-- Voice -->
        <section class="settings-section" id="section-voice">
          <h3>Voice</h3>
          <p class="status-detail" id="voice-active">Loading voices…</p>

          <div class="settings-field">
            <label>Engine</label>
            <select id="input-voice-engine"></select>
          </div>

          <div class="settings-field">
            <label>Voice</label>
            <select id="input-voice-name"></select>
          </div>

          <div class="settings-actions">
            <button class="settings-btn" id="btn-voice-preview">&#9654; Preview</button>
            <button class="settings-btn primary" id="btn-voice-use">Use this voice</button>
          </div>
          <p class="status-detail" id="voice-msg"></p>
        </section>

        <!-- API Keys -->
        <section class="settings-section" id="section-api-keys">
          <h3>API Keys</h3>

          <div class="settings-field">
            <label>Fish Audio API Key</label>
            <div class="settings-input-row">
              <input type="password" id="input-fish-key" placeholder="Fish Audio key..." />
              <button class="settings-btn" id="btn-test-fish">Test</button>
              <span class="status-dot" id="status-fish"></span>
            </div>
          </div>

          <div class="settings-field">
            <label>Fish Voice ID</label>
            <div class="settings-input-row">
              <input type="text" id="input-fish-voice-id" placeholder="612b878b113047d9a770c069c8b4fdfe" />
              <button class="settings-btn" id="btn-save-voice-id">Save</button>
            </div>
          </div>

          <div class="settings-actions">
            <button class="settings-btn primary" id="btn-save-keys">Save Keys</button>
          </div>
          <p class="settings-restart-notice" id="keys-restart-notice" style="display:none">
            Saved. Restart the server (menu &rarr; Restart Server) for this to take effect.
          </p>
        </section>

        <!-- Connection Status -->
        <section class="settings-section" id="section-status">
          <h3>Connection Status</h3>
          <div class="status-grid">
            <div class="status-row"><span class="status-dot" id="status-claude-cli"></span><span>Claude Code CLI</span></div>
            <div class="status-row"><span class="status-dot" id="status-server"></span><span>Server</span><span class="status-detail" id="status-server-detail"></span></div>
          </div>
        </section>

        <!-- User Preferences -->
        <section class="settings-section" id="section-preferences">
          <h3>User Preferences</h3>

          <div class="settings-field">
            <label>Your Name</label>
            <input type="text" id="input-user-name" placeholder="Your name" />
          </div>

          <div class="settings-field">
            <label>Honorific</label>
            <select id="input-honorific">
              <option value="sir">Sir</option>
              <option value="ma'am">Ma'am</option>
              <option value="none">None</option>
            </select>
          </div>

          <div class="settings-field">
            <label>Wake word</label>
            <select id="input-wake-word">
              <option value="true">Only respond after I say "Jarvis"</option>
              <option value="false">Respond to everything I say</option>
            </select>
          </div>

          <div class="settings-field">
            <label>Task animations</label>
            <select id="input-activity">
              <option value="true">On: animate around the orb while he works</option>
              <option value="false">Off: just the orb</option>
            </select>
          </div>

          <div class="settings-field">
            <label>Preview an animation</label>
            <div class="settings-input-row" id="activity-previews" style="flex-wrap:wrap;gap:6px"></div>
          </div>

          <div class="settings-actions">
            <button class="settings-btn primary" id="btn-save-prefs">Save Preferences</button>
          </div>
        </section>

        <!-- System Info -->
        <section class="settings-section" id="section-sysinfo">
          <h3>System Info</h3>
          <div class="sysinfo-grid">
            <div class="sysinfo-row"><span class="sysinfo-label">Server port</span><span id="sysinfo-port">--</span></div>
            <div class="sysinfo-row"><span class="sysinfo-label">Uptime</span><span id="sysinfo-uptime">--</span></div>
          </div>
        </section>

        <!-- Setup Navigation (first-time only) -->
        <div class="setup-nav" id="setup-nav" style="display:none">
          <button class="settings-btn primary" id="btn-setup-next">Next</button>
        </div>

      </div>
    </div>
  `;
}

// ---------------------------------------------------------------------------
// Panel lifecycle
// ---------------------------------------------------------------------------

function createPanel(): HTMLElement {
  const container = document.createElement("div");
  container.id = "settings-container";
  container.innerHTML = buildPanelHTML();
  document.body.appendChild(container);
  return container;
}

function setDotStatus(id: string, status: "green" | "red" | "yellow" | "off") {
  const dot = document.getElementById(id);
  if (!dot) return;
  dot.className = "status-dot";
  if (status !== "off") dot.classList.add(`status-${status}`);
}

function formatUptime(seconds: number): string {
  if (seconds < 60) return `${Math.floor(seconds)}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return `${h}h ${m}m`;
}

async function loadStatus() {
  try {
    const status = await apiGet<StatusResponse>("/api/settings/status");

    setDotStatus("status-claude-cli", status.claude_code_installed ? "green" : "red");
    setDotStatus("status-server", "green");

    const serverDetail = document.getElementById("status-server-detail");
    if (serverDetail) serverDetail.textContent = `port ${status.server_port} | up ${formatUptime(status.uptime_seconds)}`;

    // API key status dots
    setDotStatus("status-fish", status.env_keys_set.fish_audio ? "green" : "red");

    // System info
    const portEl = document.getElementById("sysinfo-port");
    if (portEl) portEl.textContent = String(status.server_port);
    const upEl = document.getElementById("sysinfo-uptime");
    if (upEl) upEl.textContent = formatUptime(status.uptime_seconds);

    return status;
  } catch (e) {
    console.error("[settings] failed to load status:", e);
    // EVERY dot, not just the server's. The CLI and Fish dots are drawn from
    // fields of the answer that never arrived, so leaving them green states
    // as fact something this call failed to find out. "off" is the absence
    // of a reading, which is what we have.
    setDotStatus("status-server", "red");
    setDotStatus("status-claude-cli", "off");
    setDotStatus("status-fish", "off");
    const serverDetail = document.getElementById("status-server-detail");
    if (serverDetail) serverDetail.textContent = "no answer from the server";
    for (const id of ["sysinfo-port", "sysinfo-uptime"]) {
      const node = document.getElementById(id);
      if (node) node.textContent = "—";
    }
    return null;
  }
}

async function loadPreferences() {
  try {
    const prefs = await apiGet<PreferencesResponse>("/api/settings/preferences");
    const nameEl = document.getElementById("input-user-name") as HTMLInputElement;
    const honEl = document.getElementById("input-honorific") as HTMLSelectElement;
    if (nameEl) nameEl.value = prefs.user_name || "";
    if (honEl) honEl.value = prefs.honorific || "sir";
    const wakeEl = document.getElementById("input-wake-word") as HTMLSelectElement;
    if (wakeEl) wakeEl.value = prefs.wake_word ? "true" : "false";
    const actEl = document.getElementById("input-activity") as HTMLSelectElement;
    if (actEl) actEl.value = prefs.activity === false ? "false" : "true";
  } catch (e) {
    console.error("[settings] failed to load preferences:", e);
  }
}

// ---------------------------------------------------------------------------
// Voice picker
// ---------------------------------------------------------------------------

let voiceEngines: VoiceEngine[] = [];
let previewAudio: HTMLAudioElement | null = null;

function engineById(id: string): VoiceEngine | undefined {
  return voiceEngines.find((e) => e.id === id);
}

function fillVoiceOptions(engineId: string, selected?: string) {
  const sel = document.getElementById("input-voice-name") as HTMLSelectElement | null;
  if (!sel) return;
  const engine = engineById(engineId);
  sel.innerHTML = "";
  const voices = engine?.voices ?? [];
  if (!voices.length) {
    const opt = document.createElement("option");
    opt.value = "";
    opt.textContent = engineId === "fish" ? "Uses the Fish Voice ID below" : "No voices found";
    sel.appendChild(opt);
    sel.disabled = true;
    return;
  }
  sel.disabled = false;
  for (const v of voices) {
    const opt = document.createElement("option");
    opt.value = v.id;
    opt.textContent = `${v.name} (${v.accent}, ${v.gender})`;
    sel.appendChild(opt);
  }
  sel.value = selected && voices.some((v) => v.id === selected) ? selected : voices[0].id;
}

function setVoiceMsg(text: string) {
  const el = document.getElementById("voice-msg");
  if (el) el.textContent = text;
}

async function loadVoices() {
  try {
    const data = await apiGet<VoicesResponse>("/api/voices");
    voiceEngines = data.engines;
    const engineSel = document.getElementById("input-voice-engine") as HTMLSelectElement | null;
    if (!engineSel) return;
    engineSel.innerHTML = "";
    for (const e of data.engines) {
      const opt = document.createElement("option");
      opt.value = e.id;
      opt.textContent = e.available ? e.label : `${e.label} (not set up)`;
      opt.disabled = !e.available;
      engineSel.appendChild(opt);
    }
    const current = data.active_engine || data.engines.find((e) => e.available)?.id || "";
    engineSel.value = current;
    fillVoiceOptions(current, engineById(current)?.voice);
    const active = document.getElementById("voice-active");
    if (active) {
      const e = engineById(data.active_engine);
      const v = e?.voices.find((x) => x.id === e.voice);
      active.textContent = e
        ? `Speaking now with: ${e.label.split(" (")[0]}${v ? ` / ${v.name}` : ""}`
        : "No voice available";
    }
  } catch (e) {
    console.error("[settings] failed to load voices:", e);
    setVoiceMsg("Could not load the voice list.");
  }
}

function selectedVoice(): { engine: string; voice: string } {
  const engine = (document.getElementById("input-voice-engine") as HTMLSelectElement).value;
  const voice = (document.getElementById("input-voice-name") as HTMLSelectElement).value;
  return { engine, voice };
}

async function previewVoice() {
  const { engine, voice } = selectedVoice();
  setVoiceMsg("Generating preview…");
  try {
    const res = await fetch("/api/voices/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ engine, voice }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      setVoiceMsg(`Preview failed: ${err.error ?? res.status}`);
      return;
    }
    const url = URL.createObjectURL(await res.blob());
    previewAudio?.pause();
    previewAudio = new Audio(url);
    previewAudio.onended = () => URL.revokeObjectURL(url);
    await previewAudio.play();
    setVoiceMsg("");
  } catch (e) {
    setVoiceMsg(`Preview failed: ${e}`);
  }
}

async function useVoice() {
  const { engine, voice } = selectedVoice();
  const result = await apiPost<{ success: boolean; error?: string }>("/api/voices/select", { engine, voice });
  if (result.success) {
    setVoiceMsg("Saved. JARVIS uses this voice from his next sentence.");
    await loadVoices();
  } else {
    setVoiceMsg(`Could not switch: ${result.error ?? "unknown error"}`);
  }
}

const ACTIVITY_PREVIEWS: { label: string; body: Record<string, string> }[] = [
  { label: "Coding", body: { kind: "coding", mode: "write", file: "server.py", ext: "py" } },
  { label: "Tests", body: { kind: "coding", mode: "test" } },
  { label: "Browsing", body: { kind: "browsing", mode: "browse" } },
  { label: "Research", body: { kind: "research", mode: "search" } },
  { label: "Files", body: { kind: "files", mode: "read", file: "report.docx", ext: "docx" } },
  { label: "Memory", body: { kind: "memory", mode: "recall" } },
  { label: "Desktop", body: { kind: "desktop", mode: "mouse" } },
  { label: "Typing", body: { kind: "desktop", mode: "typing" } },
  { label: "Build", body: { kind: "build", mode: "start" } },
  { label: "Helpers", body: { kind: "swarm", mode: "start" } },
  { label: "Holo screen", body: { kind: "holo" } },
  { label: "Success", body: { kind: "result", outcome: "success" } },
  { label: "Error", body: { kind: "result", outcome: "error" } },
];

function buildActivityPreviews() {
  const host = document.getElementById("activity-previews");
  if (!host || host.childElementCount) return;
  for (const p of ACTIVITY_PREVIEWS) {
    const b = document.createElement("button");
    b.className = "settings-btn";
    b.textContent = p.label;
    b.addEventListener("click", () => { apiPost("/api/activity/preview", p.body).catch(() => {}); });
    host.appendChild(b);
  }
}

function wireEvents() {
  buildActivityPreviews();
  // Voice picker
  document.getElementById("input-voice-engine")?.addEventListener("change", (ev) => {
    const id = (ev.target as HTMLSelectElement).value;
    fillVoiceOptions(id, engineById(id)?.voice);
  });
  document.getElementById("btn-voice-preview")?.addEventListener("click", previewVoice);
  document.getElementById("btn-voice-use")?.addEventListener("click", useVoice);

  // Close
  document.getElementById("settings-close")?.addEventListener("click", closeSettings);
  document.getElementById("settings-backdrop")?.addEventListener("click", closeSettings);

  // Save keys
  document.getElementById("btn-save-keys")?.addEventListener("click", async () => {
    const fishKey = (document.getElementById("input-fish-key") as HTMLInputElement).value.trim();

    let savedAny = false;
    if (fishKey) {
      await apiPost("/api/settings/keys", { key_name: "FISH_API_KEY", key_value: fishKey });
      savedAny = true;
    }
    await loadStatus();

    const notice = document.getElementById("keys-restart-notice");
    if (notice) notice.style.display = savedAny ? "block" : "none";
  });

  // Save voice ID
  document.getElementById("btn-save-voice-id")?.addEventListener("click", async () => {
    const voiceId = (document.getElementById("input-fish-voice-id") as HTMLInputElement).value.trim();
    if (voiceId) {
      await apiPost("/api/settings/keys", { key_name: "FISH_VOICE_ID", key_value: voiceId });
    }
  });

  // Test Fish
  document.getElementById("btn-test-fish")?.addEventListener("click", async () => {
    setDotStatus("status-fish", "yellow");
    const key = (document.getElementById("input-fish-key") as HTMLInputElement).value.trim();
    try {
      const result = await apiPost<{ valid: boolean; error?: string }>("/api/settings/test-fish", { key_value: key || undefined });
      setDotStatus("status-fish", result.valid ? "green" : "red");
    } catch {
      setDotStatus("status-fish", "red");
    }
  });

  // Save preferences
  document.getElementById("btn-save-prefs")?.addEventListener("click", async () => {
    const user_name = (document.getElementById("input-user-name") as HTMLInputElement).value.trim();
    const honorific = (document.getElementById("input-honorific") as HTMLSelectElement).value;
    await apiPost("/api/settings/preferences", { user_name, honorific });
    const wake = (document.getElementById("input-wake-word") as HTMLSelectElement).value;
    await apiPost("/api/settings/keys", { key_name: "JARVIS_WAKE_WORD", key_value: wake });
    const act = (document.getElementById("input-activity") as HTMLSelectElement).value;
    await apiPost("/api/settings/keys", { key_name: "JARVIS_ACTIVITY", key_value: act });
    window.dispatchEvent(new CustomEvent("jarvis-activity-pref", { detail: act === "true" }));
    await loadStatus();
  });

  // Setup next button
  document.getElementById("btn-setup-next")?.addEventListener("click", advanceSetup);
}

// ---------------------------------------------------------------------------
// First-time setup wizard
// ---------------------------------------------------------------------------

function enterSetupMode() {
  isFirstTimeSetup = true;
  setupStep = 0;

  const welcome = document.getElementById("settings-welcome");
  if (welcome) welcome.style.display = "block";

  const nav = document.getElementById("setup-nav");
  if (nav) nav.style.display = "flex";

  // Hide sections except API keys
  showSetupStep(0);
}

function showSetupStep(step: number) {
  const sections = ["section-api-keys", "section-preferences"];
  sections.forEach((id, i) => {
    const el = document.getElementById(id);
    if (!el) return;
    if (step === 0 && i === 0) el.style.display = "";
    else if (step === 1 && i === 1) el.style.display = "";
    else el.style.display = "none";
  });

  const nextBtn = document.getElementById("btn-setup-next");
  if (nextBtn) {
    if (step === 0) nextBtn.textContent = "Next: Set Your Name";
    else if (step === 1) nextBtn.textContent = "Finish Setup";
    else nextBtn.style.display = "none";
  }
}

async function advanceSetup() {
  setupStep++;
  if (setupStep >= 2) {
    // Done — save everything and close
    isFirstTimeSetup = false;
    const welcome = document.getElementById("settings-welcome");
    if (welcome) welcome.style.display = "none";
    const nav = document.getElementById("setup-nav");
    if (nav) nav.style.display = "none";

    // Show all sections
    ["section-voice", "section-api-keys", "section-status", "section-preferences", "section-sysinfo"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.style.display = "";
    });

    closeSettings();
    return;
  }
  showSetupStep(setupStep);
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export async function openSettings() {
  if (isOpen) return;
  isOpen = true;

  if (!panelEl) {
    panelEl = createPanel();
    wireEvents();
  }

  panelEl.style.display = "block";

  // Trigger animation
  requestAnimationFrame(() => {
    panelEl!.classList.add("open");
  });

  // Load data
  const status = await loadStatus();
  await loadPreferences();
  await loadVoices();

  // First-time setup only when he has no voice at all; a free voice counts.
  if (status && !status.env_keys_set.fish_audio && !status.voice_engine) {
    enterSetupMode();
  }
}

export function closeSettings() {
  if (!panelEl || !isOpen) return;
  isOpen = false;
  panelEl.classList.remove("open");
  setTimeout(() => {
    if (panelEl) panelEl.style.display = "none";
  }, 300);
}

export function isSettingsOpen(): boolean {
  return isOpen;
}

/**
 * Check if first-time setup is needed and auto-open.
 */
export async function checkFirstTimeSetup(): Promise<boolean> {
  try {
    const status = await apiGet<StatusResponse>("/api/settings/status");
    if (!status.env_keys_set.fish_audio && !status.voice_engine) {
      openSettings();
      return true;
    }
  } catch {
    // Server not ready yet, skip
  }
  return false;
}

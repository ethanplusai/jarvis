/* Local demo only (not committed): runs the real app with a fake socket and a clicker panel that
   pushes the same messages the server would, so every animation can be triggered by hand. */
type Msg = Record<string, unknown>;
const handlers: ((e: { data: string }) => void)[] = [];
class FakeWS {
  static OPEN = 1; readyState = 1; onopen: (() => void) | null = null; onmessage: ((e: { data: string }) => void) | null = null; onclose: (() => void) | null = null; onerror: (() => void) | null = null;
  constructor(_url: string) { setTimeout(() => { this.onopen?.(); handlers.push((e) => this.onmessage?.(e)); }, 50); }
  send(_d: unknown) {} close() {}
}
(window as unknown as { WebSocket: unknown }).WebSocket = FakeWS;
const push = (m: Msg) => { const e = { data: JSON.stringify(m) }; for (const h of handlers) h(e); };
const act = (kind: string, extra: Msg = {}) => push({ type: "activity", kind, ...extra });
(window as unknown as Record<string, unknown>).__push = push;

const GROUPS: [string, [string, () => void][]][] = [
  ["Voice state", [
    ["Listening", () => push({ type: "status", state: "idle" })],
    ["Thinking", () => push({ type: "status", state: "thinking" })],
    ["Speaking", () => push({ type: "status", state: "speaking" })],
    ["Compacting", () => push({ type: "status", state: "compacting" })],
  ]],
  ["Working (orb animations)", [
    ["Write code", () => act("coding", { mode: "write", file: "app.ts", ext: "ts" })],
    ["Read code", () => act("coding", { mode: "read", file: "main.py", ext: "py" })],
    ["Run tests", () => act("coding", { mode: "test" })],
    ["Browse", () => act("browsing")],
    ["Research", () => act("research")],
    ["Files", () => act("files", { mode: "read", file: "notes.md", ext: "md" })],
    ["Search files", () => act("files", { mode: "search" })],
    ["Delete files", () => act("files", { mode: "delete" })],
    ["Recall memory", () => act("memory", { mode: "recall" })],
    ["Write memory", () => act("memory", { mode: "write" })],
    ["Desktop click", () => act("desktop", { mode: "click" })],
    ["Desktop typing", () => act("desktop", { mode: "typing" })],
    ["Build", () => act("build", { preview: true })],
    ["Swarm helper", () => act("swarm", { preview: true })],
  ]],
  ["Results", [
    ["Result: ok", () => act("result", { outcome: "ok" })],
    ["Result: needs you", () => act("result", { outcome: "needs" })],
    ["Result: error", () => act("result", { outcome: "error" })],
    ["Verdict: pass", () => act("verdict", { mode: "pass" })],
    ["Verdict: fail", () => act("verdict", { mode: "fail" })],
    ["Learned something", () => act("memory", { mode: "learn" })],
  ]],
];
const SHOW: [number, () => void][] = [
  [0, () => push({ type: "status", state: "thinking" })], [6000, () => push({ type: "status", state: "speaking" })], [12000, () => push({ type: "status", state: "idle" })],
  [14000, () => act("coding", { mode: "write", file: "app.ts", ext: "ts" })], [20000, () => act("browsing")], [26000, () => act("research")],
  [32000, () => act("result", { outcome: "ok" })], [38000, () => push({ type: "status", state: "thinking" })], [46000, () => push({ type: "status", state: "idle" })],
];
const css = document.createElement("style");
css.textContent = `#demo{position:fixed;left:8px;top:8px;z-index:99999;max-height:calc(100vh - 16px);width:218px;overflow:auto;background:rgba(5,8,14,.86);border:1px solid rgba(76,168,232,.3);border-radius:8px;padding:8px;font:11px system-ui;color:#9fc4ec;backdrop-filter:blur(6px)}#demo h4{margin:8px 0 4px;font:600 10px system-ui;letter-spacing:.12em;text-transform:uppercase;color:#6f93bd}#demo h4:first-child{margin-top:0}#demo .b{display:flex;flex-wrap:wrap;gap:4px}#demo button{background:rgba(76,168,232,.1);color:#cfe6ff;border:1px solid rgba(76,168,232,.35);border-radius:5px;padding:3px 7px;font:11px system-ui;cursor:pointer}#demo button:hover{background:rgba(76,168,232,.3)}#demo .x{float:right;cursor:pointer;opacity:.6}`;
document.head.append(css);
const panel = document.createElement("div"); panel.id = "demo";
const head = document.createElement("h4"); head.textContent = "Demo clicker"; const x = document.createElement("span"); x.className = "x"; x.textContent = "hide (H)"; x.onclick = () => (panel.style.display = "none"); head.append(x); panel.append(head);
for (const [name, items] of GROUPS) { const h = document.createElement("h4"); h.textContent = name; const row = document.createElement("div"); row.className = "b"; for (const [label, fn] of items) { const b = document.createElement("button"); b.textContent = label; b.onclick = fn; row.append(b); } panel.append(h, row); }
const h2 = document.createElement("h4"); h2.textContent = "Showcase"; const r2 = document.createElement("div"); r2.className = "b"; const run = document.createElement("button"); run.textContent = "Run 50-second tour";
run.onclick = () => { for (const [t, fn] of SHOW) setTimeout(fn, t); }; r2.append(run); panel.append(h2, r2);
const note = document.createElement("div"); note.style.cssText = "margin-top:8px;color:#6f93bd;line-height:1.4"; note.textContent = "Face shows while thinking or speaking."; panel.append(note);
document.body.append(panel);
addEventListener("keydown", (e) => { if (e.key === "h" || e.key === "H") panel.style.display = panel.style.display === "none" ? "" : "none"; });
import("./main");

/* ======================================================================================
   Presentation mode: a scripted tour with titles and captions, optionally recorded to a video file.
   ====================================================================================== */
const sleepMs = (ms: number) => new Promise((r) => setTimeout(r, ms));

// A stand-in microphone, so the listening animations can be shown without a person speaking.
let micCtx: AudioContext | null = null, micGain: GainNode | null = null, micTimer = 0;
const fakeMic = () => {
  if (micCtx) return micCtx;
  const ctx = new AudioContext(), dest = ctx.createMediaStreamDestination();
  micGain = ctx.createGain(); micGain.gain.value = 0;
  const noise = ctx.createBufferSource(), buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * .5;
  noise.buffer = buf; noise.loop = true;
  const band = ctx.createBiquadFilter(); band.type = "bandpass"; band.frequency.value = 600; band.Q.value = .7;
  noise.connect(band).connect(micGain).connect(dest); noise.start();
  (navigator.mediaDevices as unknown as { getUserMedia: unknown }).getUserMedia = async () => dest.stream;
  micCtx = ctx; return ctx;
};
const userSpeaks = (seconds: number) => {
  if (!micGain || !micCtx) return;
  const t0 = performance.now(); clearInterval(micTimer);
  micTimer = window.setInterval(() => {
    const t = (performance.now() - t0) / 1000;
    if (t > seconds) { micGain!.gain.value = 0; clearInterval(micTimer); return; }
    micGain!.gain.value = .12 + .28 * Math.abs(Math.sin(t * 7.3) * Math.sin(t * 2.1 + 1));
  }, 40);
};
if (navigator.mediaDevices) fakeMic();   // installed before the app asks for the microphone

// A made-up window to hang in the overhead viewer.
const fakeWindowPng = () => {
  const c = document.createElement("canvas"); c.width = 640; c.height = 400; const g = c.getContext("2d")!;
  g.fillStyle = "#f4f7fb"; g.fillRect(0, 0, 640, 400); g.fillStyle = "#2b6cb0"; g.fillRect(0, 0, 640, 34);
  g.fillStyle = "#fff"; g.font = "600 14px system-ui"; g.fillText("Quarterly review", 14, 22);
  g.fillStyle = "#1a2433"; g.font = "600 22px system-ui"; g.fillText("Revenue by region", 24, 80);
  [[.62, "#2b6cb0"], [.9, "#3182ce"], [.45, "#63b3ed"], [.75, "#4299e1"], [.55, "#2b6cb0"], [.95, "#3182ce"]].forEach(([v, col], i) => { g.fillStyle = col as string; const hh = 200 * (v as number); g.fillRect(40 + i * 92, 360 - hh, 62, hh); });
  g.fillStyle = "#6b7a90"; g.font = "13px system-ui"; for (let i = 0; i < 4; i++) g.fillRect(24, 110 + i * 0, 0, 0);
  return c.toDataURL("image/png").split(",")[1];
};

interface Step { at: number; chapter?: string; title?: string; sub?: string; run?: () => void; hold?: boolean }
const S = (kind: string, extra: Msg = {}) => () => act(kind, extra);
const ST = (state: string) => () => push({ type: "status", state });
const WORK: [string, string, () => void][] = [
  ["Writing code", "Streams of syntax flow through him as a file is written.", S("coding", { mode: "write", file: "app.ts", ext: "ts" })],
  ["Reading code", "Threads weave through the files he is reading.", S("coding", { mode: "read", file: "main.py", ext: "py" })],
  ["Running tests", "A test run shown as a live check against the suite.", S("coding", { mode: "test" })],
  ["Browsing the web", "Pages open and close around him as he reads.", S("browsing")],
  ["Researching", "Sources gather and cross-link as he researches.", S("research")],
  ["Opening files", "Documents drift in as he opens and reads them.", S("files", { mode: "read", file: "notes.md", ext: "md" })],
  ["Searching files", "A beam sweeps the folder while he searches.", S("files", { mode: "search" })],
  ["Deleting files", "Files are cleared, deliberately and visibly.", S("files", { mode: "delete" })],
  ["Recalling memory", "Memories surface when he searches what he knows.", S("memory", { mode: "recall" })],
  ["Remembering", "A new memory blooms and is filed away.", S("memory", { mode: "write" })],
  ["Using the desktop", "A tethered cursor clicks through your applications.", S("desktop", { mode: "click" })],
  ["Typing for you", "The cursor types into the window he is working in.", S("desktop", { mode: "typing" })],
  ["Running a build", "A long build shown as a planned, phased construction.", S("build", { preview: true })],
  ["Calling in helpers", "Helper agents appear as a swarm around him.", S("swarm", { preview: true })],
];
const build = (): { steps: Step[]; total: number } => {
  const st: Step[] = []; let t = 0;
  const add = (len: number, s: Omit<Step, "at">) => { st.push({ at: t, ...s }); t += len; };
  add(6, { chapter: "", title: "JARVIS", sub: "A voice-first command deck for your whole operation", hold: true, run: ST("idle") });
  add(14, { chapter: "2 · HE LISTENS", title: "His face gathers as you speak", sub: "Inward rings follow your voice while he listens; the face forms out of the orb.", run: () => { push({ type: "status", state: "idle" }); userSpeaks(12); } });
  add(16, { chapter: "3 · HE THINKS", title: "Thought climbs through his mind", sub: "While he thinks, three hair links run from his mind to the screens he is leaning on.", run: ST("thinking") });
  add(14, { chapter: "4 · HE SPEAKS", title: "His voice rings through the particles", sub: "Speech drives the face and the surrounding light.", run: ST("speaking") });
  add(12, { chapter: "5 · AT REST", title: "Quiet, but never still", sub: "He settles back into the orb and the floor, quiet but never still.", run: ST("idle") });
  WORK.forEach(([title, sub, fn], i) => add(7, { chapter: `6 · HE WORKS  ${i + 1}/${WORK.length}`, title, sub, run: fn }));
  add(7, { chapter: "7 · RESULTS", title: "A finished run, clearly signalled", sub: "Green when it succeeds.", run: S("result", { outcome: "ok" }) });
  add(7, { chapter: "7 · RESULTS", title: "When he needs you", sub: "Amber asks for your attention.", run: S("result", { outcome: "needs" }) });
  add(7, { chapter: "7 · RESULTS", title: "When something fails", sub: "Red, never hidden.", run: S("result", { outcome: "error" }) });
  add(6, { chapter: "7 · RESULTS", title: "Verdicts on tests", sub: "A passing run.", run: S("verdict", { mode: "pass" }) });
  add(6, { chapter: "7 · RESULTS", title: "Verdicts on tests", sub: "A failing run.", run: S("verdict", { mode: "fail" }) });
  add(7, { chapter: "7 · RESULTS", title: "He learns", sub: "A lesson is recorded for next time.", run: S("memory", { mode: "learn" }) });
  add(16, { chapter: "8 · HE SEES YOUR SCREEN", title: "The overhead viewer", sub: "When he looks at a window it hangs above him on fine threads, with your pointer traced.", run: () => { push({ type: "holo", on: true, verb: "reading", where: "Quarterly review", screen: true }); push({ type: "holo_frame", png: fakeWindowPng(), cursor: [.5, .45] }); } });
  add(8, { chapter: "9 · HOUSEKEEPING", title: "Compacting his memory", sub: "A pause that is shown, never mistaken for a crash.", run: () => { push({ type: "holo", on: false }); ST("compacting")(); } });
  add(8, { chapter: "", title: "JARVIS", sub: "See everything he is doing, at a glance.", hold: true, run: ST("idle") });
  return { steps: st, total: t };
};

/* Captions: one drawing routine, used on screen and in the recording. */
interface Cap { chapter: string; title: string; sub: string; hold: boolean; age: number; progress: number; marks: number[] }
let cap: Cap | null = null;
const drawCaption = (g: CanvasRenderingContext2D, W: number, H: number) => {
  if (!cap) return; const u = H / 720, a = Math.min(1, cap.age / .6);
  g.save();
  if (cap.hold) {
    g.fillStyle = `rgba(3,5,10,${.62 * a})`; g.fillRect(0, 0, W, H);
    g.textAlign = "center"; g.fillStyle = `rgba(255,255,255,${a})`; g.font = `700 ${86 * u}px system-ui`; (g as unknown as { letterSpacing: string }).letterSpacing = `${18 * u}px`; g.fillText(cap.title, W / 2 + 9 * u, H / 2 - 6 * u);
    (g as unknown as { letterSpacing: string }).letterSpacing = "0px"; g.fillStyle = `rgba(170,226,255,${a * .9})`; g.font = `400 ${22 * u}px system-ui`; g.fillText(cap.sub, W / 2, H / 2 + 46 * u);
    g.strokeStyle = `rgba(76,168,232,${a * .6})`; g.lineWidth = 1; g.beginPath(); g.moveTo(W / 2 - 90 * u, H / 2 + 22 * u); g.lineTo(W / 2 + 90 * u, H / 2 + 22 * u); g.stroke();
  } else {
    const x = 56 * u, y = H - 118 * u, bw = Math.min(W - 112 * u, 760 * u), slide = (1 - a) * 14 * u;
    const gr = g.createLinearGradient(0, H - 230 * u, 0, H); gr.addColorStop(0, "rgba(3,5,10,0)"); gr.addColorStop(1, `rgba(3,5,10,${.82 * a})`); g.fillStyle = gr; g.fillRect(0, H - 230 * u, W, 230 * u);
    g.globalAlpha = a; g.textAlign = "left";
    g.fillStyle = "rgba(76,168,232,.9)"; g.fillRect(x, y - 6 * u + slide, 3 * u, 62 * u);
    g.fillStyle = "#6fb8f0"; g.font = `600 ${12 * u}px system-ui`; (g as unknown as { letterSpacing: string }).letterSpacing = `${3 * u}px`; g.fillText(cap.chapter, x + 16 * u, y + 6 * u + slide);
    (g as unknown as { letterSpacing: string }).letterSpacing = "0px"; g.fillStyle = "#fff"; g.font = `600 ${30 * u}px system-ui`; g.fillText(cap.title, x + 16 * u, y + 40 * u + slide);
    g.fillStyle = "rgba(200,225,250,.85)"; g.font = `400 ${15 * u}px system-ui`;
    const words = cap.sub.split(" "); let line = "", ly = y + 66 * u + slide; for (const w of words) { const test = line ? line + " " + w : w; if (g.measureText(test).width > bw && line) { g.fillText(line, x + 16 * u, ly); line = w; ly += 20 * u; } else line = test; } g.fillText(line, x + 16 * u, ly);
    g.globalAlpha = 1;
  }
  // progress, with a tick at every chapter
  g.fillStyle = "rgba(76,168,232,.18)"; g.fillRect(0, H - 3 * u, W, 3 * u); g.fillStyle = "rgba(111,184,240,.95)"; g.fillRect(0, H - 3 * u, W * cap.progress, 3 * u);
  g.fillStyle = "rgba(255,255,255,.5)"; for (const m of cap.marks) g.fillRect(W * m - u, H - 3 * u, 2 * u, 3 * u);
  g.restore();
};

const capCv = document.createElement("canvas"); capCv.style.cssText = "position:fixed;inset:0;width:100%;height:100%;z-index:99990;pointer-events:none"; document.body.append(capCv);
const capLoop = () => { const w = innerWidth, h = innerHeight, d = Math.min(2, devicePixelRatio || 1); if (capCv.width !== Math.round(w * d)) { capCv.width = Math.round(w * d); capCv.height = Math.round(h * d); } const g = capCv.getContext("2d")!; g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, capCv.width, capCv.height); drawCaption(g, capCv.width, capCv.height); requestAnimationFrame(capLoop); };
requestAnimationFrame(capLoop);

/* Recording: every canvas of the page, composed in order with the captions on top. */
let recorder: MediaRecorder | null = null, recCv: HTMLCanvasElement | null = null, recRaf = 0;
const startRecording = (): Promise<Blob> => new Promise((resolve) => {
  const W = 1920, H = Math.round(W * innerHeight / innerWidth / 2) * 2; recCv = document.createElement("canvas"); recCv.width = W; recCv.height = H;
  const g = recCv.getContext("2d")!;
  const frame = () => {
    g.globalCompositeOperation = "source-over"; g.globalAlpha = 1; g.fillStyle = "#050508"; g.fillRect(0, 0, W, H);
    const cvs = [...document.querySelectorAll("canvas")].filter((c) => c !== capCv && c !== recCv && c.width > 0 && getComputedStyle(c).display !== "none");
    const z = (c: Element) => Number(getComputedStyle(c).zIndex) || 0;
    cvs.map((c, i) => [c, i] as const).sort((a, b) => z(a[0]) - z(b[0]) || a[1] - b[1]).forEach(([c]) => {
      const cs = getComputedStyle(c), op = Number(cs.opacity); if (op < .01) return;
      g.globalAlpha = op; g.globalCompositeOperation = cs.mixBlendMode === "screen" ? "screen" : "source-over";
      try { g.drawImage(c as HTMLCanvasElement, 0, 0, W, H); } catch { /* a canvas that cannot be read */ }
    });
    g.globalAlpha = 1; g.globalCompositeOperation = "source-over"; drawCaption(g, W, H);
    recRaf = requestAnimationFrame(frame);
  };
  frame();
  const types = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"], mime = types.find((t) => MediaRecorder.isTypeSupported(t)) || "";
  const chunks: BlobPart[] = []; recorder = new MediaRecorder(recCv.captureStream(30), { mimeType: mime, videoBitsPerSecond: 8_000_000 });
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  recorder.onstop = () => { cancelAnimationFrame(recRaf); resolve(new Blob(chunks, { type: "video/webm" })); };
  recorder.start(1000);
});

const SPEED = Number(new URLSearchParams(location.search).get("speed")) || 1;
let running = false, cancel = false;
const status = document.createElement("div"); status.style.cssText = "position:fixed;right:12px;top:12px;z-index:99995;font:600 11px system-ui;color:#fff;background:rgba(200,40,40,.85);padding:4px 9px;border-radius:12px;display:none";
document.body.append(status);
const tour = async (record: boolean) => {
  if (running) return; running = true; cancel = false;
  const { steps, total } = build(), seen = new Set<string>(), marks: number[] = []; for (const st of steps) { const m = /^(d+) ·/.exec(st.chapter || ""); if (m && !seen.has(m[1])) { seen.add(m[1]); marks.push(st.at / total); } }
  panel.style.display = "none"; if (record) { status.textContent = "● RECORDING"; status.style.display = ""; }
  const blobP = record ? startRecording() : null; push({ type: "status", state: "idle" });
  const t0 = performance.now();
  for (let i = 0; i < steps.length && !cancel; i++) {
    const s = steps[i], end = i + 1 < steps.length ? steps[i + 1].at : total;
    while (!cancel && (performance.now() - t0) / 1000 * SPEED < s.at) await sleepMs(30);
    if (cancel) break;
    s.run?.(); const stepStart = performance.now();
    cap = { chapter: s.chapter || "", title: s.title || "", sub: s.sub || "", hold: !!s.hold, age: 0, progress: 0, marks };
    while (!cancel && (performance.now() - t0) / 1000 * SPEED < end) { if (cap) { cap.age = (performance.now() - stepStart) / 1000 * SPEED; cap.progress = Math.min(1, (performance.now() - t0) / 1000 * SPEED / total); } await sleepMs(30); }
  }
  cap = null; push({ type: "status", state: "idle" }); push({ type: "holo", on: false });
  if (blobP) { recorder?.stop(); const blob = await blobP, a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "jarvis-demo.webm"; document.body.append(a); a.click(); a.remove(); status.textContent = `Saved jarvis-demo.webm (${(blob.size / 1e6).toFixed(0)} MB)`; setTimeout(() => (status.style.display = "none"), 6000); }
  else status.style.display = "none";
  panel.style.display = ""; running = false;
};
const mk = (label: string, fn: () => void, strong = false) => { const b = document.createElement("button"); b.textContent = label; b.onclick = fn; if (strong) b.style.cssText = "background:rgba(93,255,176,.16);border-color:rgba(93,255,176,.55);color:#dfffee;font-weight:600"; return b; };
const ph = document.createElement("h4"); ph.textContent = "Presentation"; const pr = document.createElement("div"); pr.className = "b";
pr.append(mk("▶ Play presentation (~5 min)", () => tour(false), true), mk("● Record & download video", () => tour(true), true), mk("■ Stop", () => { cancel = true; }));
panel.insertBefore(ph, panel.children[1]); panel.insertBefore(pr, panel.children[2]);
addEventListener("keydown", (e) => { if (e.key === "Escape") cancel = true; });

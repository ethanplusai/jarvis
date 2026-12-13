/**
 * JARVIS — task animations around the live orb.
 *
 * Two transparent canvases sit around the real orb (one behind it, one in
 * front) and a manager decides which animation plays from what he is doing
 * (a layer drawn around the orb, or a motion of the orb itself: "m:" ids):
 * the server's `activity` frames (the tool he just started), his voice state
 * (thinking / speaking) and your microphone level. The command deck is the
 * always-on background; an activity dims them and plays over them.
 *
 * It only ever draws and tints the orb. It never changes what he does.
 */
import type { Orb } from "./orb";
import { LAYERS } from "./layers";
import { preloadIcons } from "./icons";
import { createHolo } from "./holo";
import type { Motions } from "./motions";

export interface ActivityDeps {
  orb: Orb;
  orbCanvas: HTMLCanvasElement;
  motions: Motions;
  getState: () => string;
  getMicLevel: () => number;
  getAnalyser: () => AnalyserNode | null;
  /** With a face, thinking and resting are the face's own, not orb motions. */
  hasFace: () => boolean;
}

interface Desc {
  type?: string; kind: string; mode?: string | null; file?: string | null; ext?: string | null; outcome?: string; preview?: boolean;
}

// How long an animation lingers after the last tool call of its kind.
const TTL: Record<string, number> = { coding: 5.5, browsing: 4.5, research: 5, files: 4.5, memory: 3.5, desktop: 5, build: 26 };
// The orb at rest, and while it lights the overhead viewer.
const HOME_LIFT = .11, VIEW_LIFT = -.07, VIEW_Z = 160;
const CAMERA_Z = 108;          // pulls the orb back so the layers have room around it
const RESULT_SECONDS = 3.4;
const POLL_MS = 4000;          // how often runs and sessions are re-read
const IDLE_SHOWN_SECONDS = 2 * 3600;
const SLEEP_AFTER = 300;       // quiet this long: asleep
const LOW_PERCENT = 85;        // usage at which "running low" shows, then every 5 above it
const CAST_SECONDS = 3.5, LEARNED_SECONDS = 6, LOW_SECONDS = 8, VERDICT_SECONDS = 3.2;
const TEST_SECONDS = 180;      // a test animation waits this long for its result
type Pick = { id: string; mode: number; verdict?: "pass" | "fail" | null; level?: number };
const SESSION_RANK: Record<string, number> = { needs_you: 0, working: 1, shell: 2, unknown: 3, idle: 4 };

function mkCanvas(z: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  Object.assign(c.style, { position: "fixed", inset: "0", width: "100%", height: "100%", pointerEvents: "none", zIndex: String(z) });
  return c;
}

export function initActivity(deps: ActivityDeps) {
  const { orb, orbCanvas, motions } = deps;
  const back = mkCanvas(0), front = mkCanvas(2);
  orbCanvas.style.zIndex = "1";
  orbCanvas.parentElement!.insertBefore(back, orbCanvas);
  orbCanvas.parentElement!.insertBefore(front, orbCanvas.nextSibling);
  const bctx = back.getContext("2d")!, fctx = front.getContext("2d")!;
  const scratch = document.createElement("canvas"), sctx = scratch.getContext("2d")!;

  let enabled = false, running = false, w = 0, h = 0, dpr = 1;
  const holo = createHolo();
  let posed = false;
  const x: any = { exts: { code: [] as string[], files: [] as string[] }, lastFile: null, fileQueue: [] as any[], audio: null, helpers: 0 };
  let sessions: any[] = [], runHelpers = 0, brainHelpers = 0, previewUntil = 0, poller = 0;

  let castUntil = 0, learnedUntil = 0, lowUntil = 0, lowLevel = 1, lowStep = 0, lessonCount = -1, polls = 0;
  let verdict: { pass: boolean; until: number } | null = null, quietSince = 0, viewing = false;
  const seconds = () => performance.now() / 1000;
  function learned() { const now = seconds(); if (now > learnedUntil) learnedUntil = now + LEARNED_SECONDS; }

  async function watchLimits() {
    const data = await (await fetch("/api/usage/limits")).json();
    const used = Math.max(0, ...(data.windows || []).filter((w: any) => !w.expired && w.utilization != null).map((w: any) => Number(w.utilization)));
    const step = used >= LOW_PERCENT ? Math.floor(used / 5) : 0;
    if (step > lowStep) { lowUntil = seconds() + LOW_SECONDS; lowLevel = Math.max(0, 1 - used / 100); }
    lowStep = step;
  }
  // Lessons can also arrive from the learning engine with no tool call to see.
  async function watchLessons() {
    const lessons = (await (await fetch("/api/learning")).json()).lessons || {};
    const total = Object.values(lessons).reduce((a: number, n: any) => a + Number(n), 0) as number;
    if (lessonCount >= 0 && total > lessonCount) learned();
    lessonCount = total;
  }

  async function poll() {
    if (document.hidden) return;
    watchLimits().catch(() => {});
    if (polls++ % 5 === 0) watchLessons().catch(() => {});
    try {
      const runs = await (await fetch("/api/runs?status=running,queued&limit=6")).json();
      runHelpers = Array.isArray(runs.runs) ? runs.runs.length : 0;
      const data = await (await fetch("/api/sessions")).json(), cutoff = Date.now() / 1000 - IDLE_SHOWN_SECONDS;
      sessions = (data.sessions || [])
        .filter((s: any) => s.state in SESSION_RANK && (s.state !== "idle" || (s.since || 0) > cutoff))
        .sort((a: any, b: any) => SESSION_RANK[a.state] - SESSION_RANK[b.state])
        .slice(0, 6);
    } catch { /* the next poll tries again */ }
  }
  const insts: Record<string, any> = {};
  for (const [id, def] of Object.entries(LAYERS)) insts[id] = { def, s: { mode: 0, time: 0 }, alpha: 0, active: false, ended: false };

  let tool: (Pick & { until: number }) | null = null;
  let result: { mode: number; t0: number } | null = null;
  let hold: { id: string; mode: number; until: number } | null = null;
  let voiceUntil = 0, thinkSince = 0, lastState = "", lastChosen = "", micLevel = 0, styled = false;

  // The orb is owned by the voice state machine. A layer may tint and pulse it, never change its state.
  const orbProxy: any = { setStyle: (s: any) => orb.setStyle(s), setLevels: (b: number, m: number) => orb.setLevels(b, m), setState() {}, setAnalyser() {} };

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2); w = window.innerWidth; h = window.innerHeight;
    for (const c of [back, front, scratch]) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    for (const i of Object.values(insts)) if (i.active) i.def.init(i.s, w, h);
  }
  window.addEventListener("resize", () => { if (enabled) resize(); });

  function layerFor(d: Desc): Pick | null {
    const m = d.mode || "";
    switch (d.kind) {
      case "coding": return m === "write" ? { id: "syntaxStream", mode: 0 } : m === "test" ? { id: "m:A02", mode: 0 } : { id: "codeWeave", mode: 0 };
      case "browsing": return { id: "m:A05", mode: 0 };
      case "research": return { id: "m:A04", mode: 0 };
      case "files": return m === "delete" ? { id: "m:T03", mode: 0 } : { id: "scannerBeam", mode: m === "search" ? 1 : 0 };
      case "memory": return m === "recall" ? { id: "m:A09", mode: 0 } : { id: "neuralBloom", mode: 1 };
      case "desktop": return { id: "tetheredCursor", mode: m === "typing" ? 1 : 0 };
      case "build": return { id: "m:A12", mode: 0 };
      default: return null;
    }
  }

  function remember(list: string[], ext: string) { const i = list.indexOf(ext); if (i >= 0) list.splice(i, 1); list.unshift(ext); list.length = Math.min(list.length, 8); }

  function handle(msg: Record<string, unknown>) {
    if (!enabled) return;
    if (msg.type === "holo" || msg.type === "holo_frame") {
      if (msg.type === "holo") { if (msg.on && !viewing) castUntil = seconds() + CAST_SECONDS; viewing = !!msg.on; }
      holo.handle(msg); return;
    }
    if (msg.type !== "activity") return;
    const d = msg as unknown as Desc, now = performance.now() / 1000;
    if (d.kind === "swarm") {
      if (d.preview) previewUntil = now + 6; else brainHelpers++;
      return;
    }
    if (d.kind === "verdict") {
      verdict = { pass: d.mode === "pass", until: now + VERDICT_SECONDS };
      if (tool?.id === "m:A02") tool = null;
      return;
    }
    if (d.kind === "memory" && d.mode === "learn") { learned(); return; }
    if (d.kind === "result") {
      if (!d.preview) brainHelpers = 0;
      result = { mode: d.outcome === "error" ? 2 : d.outcome === "needs" ? 1 : 0, t0: now };
      insts.resultBurst.active = false; insts.resultBurst.alpha = Math.min(insts.resultBurst.alpha, .2);   // a new result replays from the start
      return;
    }
    const sel = layerFor(d); if (!sel) return;
    tool = { ...sel, until: now + (d.preview ? 6 : sel.id === "m:A02" ? TEST_SECONDS : TTL[d.kind] ?? 4.5) };
    if (d.ext) {
      preloadIcons([d.ext]);
      remember(d.kind === "coding" ? x.exts.code : x.exts.files, d.ext);
      if (d.file) x.lastFile = { name: d.file, ext: d.ext };
      if (d.kind === "files") { x.fileQueue.push({ name: d.file || null, ext: d.ext }); if (x.fileQueue.length > 6) x.fileQueue.shift(); }
    } else if (d.file) x.lastFile = { name: d.file, ext: null };
  }

  function choose(now: number, state: string): Pick | null {
    if (state === "compacting") return null;      // the orb shows that itself
    if (verdict && now < verdict.until) return { id: "m:A02", mode: 0, verdict: verdict.pass ? "pass" : "fail" };
    if (result && now - result.t0 < RESULT_SECONDS) return { id: "resultBurst", mode: result.mode };
    if (hold && now < hold.until) return hold;
    if (now < castUntil) return { id: "m:A15", mode: 0 };
    if (now < learnedUntil) return { id: "m:R06", mode: 0 };
    if (tool && now < tool.until) return tool;
    if (brainHelpers > 0 || now < previewUntil) return { id: "agentSwarm", mode: 0 };
    if (state === "thinking" && !deps.hasFace()) return { id: "m:T01", mode: 0 };
    if (state === "thinking") return null;
    if (runHelpers > 0) return { id: "agentSwarm", mode: 0 };
    if (now < lowUntil) return { id: "m:R05", mode: 0, level: lowLevel };
    // Nothing to do and nobody talking: the plain orb, and much later asleep.
    const quiet = now - quietSince;
    if (state !== "speaking" && quiet > SLEEP_AFTER) return { id: "m:I13", mode: 0 };
    return null;
  }

  function reset(c: CanvasRenderingContext2D) { c.globalAlpha = 1; c.globalCompositeOperation = "source-over"; c.shadowBlur = 0; c.lineCap = "butt"; c.textAlign = "left"; }

  function paint(main: CanvasRenderingContext2D, inst: any, which: "back" | "front", dt: number, o: any) {
    const fn = inst.def[which]; if (!fn) return;
    if (inst.alpha > .97) { main.setTransform(dpr, 0, 0, dpr, 0, 0); reset(main); fn.call(inst.def, main, w, h, inst.s.time, dt, inst.s, o, x); return; }
    sctx.setTransform(dpr, 0, 0, dpr, 0, 0); sctx.clearRect(0, 0, w, h); reset(sctx);
    fn.call(inst.def, sctx, w, h, inst.s.time, dt, inst.s, o, x);
    main.save(); main.setTransform(1, 0, 0, 1, 0, 0); main.globalAlpha = inst.alpha; main.drawImage(scratch, 0, 0); main.restore();
  }

  let last = performance.now();
  let tEnv = 0;
  function frame(nowMs: number) {
    if (!enabled) { running = false; return; }
    requestAnimationFrame(frame);
    const dt = Math.min(.05, (nowMs - last) / 1000); last = nowMs; tEnv += dt;
    const now = nowMs / 1000, state = deps.getState();
    if (state !== lastState) { if (state === "thinking") thinkSince = now; lastState = state; }
    micLevel += (deps.getMicLevel() - micLevel) * .3;
    if (micLevel > .035 && state !== "speaking") voiceUntil = now + 1.1;
    // Anything going on at all starts the quiet again.
    if (!quietSince || now < voiceUntil || state === "speaking" || state === "thinking" || state === "compacting"
      || (tool && now < tool.until) || (result && now - result.t0 < RESULT_SECONDS) || brainHelpers > 0 || runHelpers > 0) quietSince = now;
    x.audio = state === "speaking" ? { analyser: deps.getAnalyser(), level: 1 } : { analyser: null, level: micLevel };

    x.helpers = Math.min(6, Math.max(runHelpers + brainHelpers, now < previewUntil ? 3 : 0));
    let want = choose(now, state);
    // A build is "done" when its activity stops: close the lattice and let it linger a moment.
    if (lastChosen && (!want || want.id !== lastChosen)) {
      const inst = insts[lastChosen];
      if (inst && inst.def.linger && !inst.ended && inst.active && !inst.def.stillRunning?.(x)) { inst.ended = true; inst.def.onEnd?.(inst.s); hold = { id: lastChosen, mode: 0, until: now + inst.def.linger }; want = choose(now, state); }
    }
    lastChosen = want ? want.id : "";

    // While the viewer is open overhead, the orb settles lower and smaller to light it from below.
    const projecting = holo.step(dt), e = projecting * projecting * (3 - 2 * projecting);
    if (e || posed) { orb.setLift(HOME_LIFT + (VIEW_LIFT - HOME_LIFT) * e); orb.setCameraZ(CAMERA_Z + (VIEW_Z - CAMERA_Z) * e); posed = e > 0; }
    const m = orb.getMetrics(), o = { cx: w / 2, cy: h / 2 - m.liftPx, R: m.radiusPx };
    let dom: any = null;
    for (const [id, inst] of Object.entries(insts)) {
      const isWant = !!want && want.id === id;
      if (isWant && !inst.active) { inst.s = { mode: 0, time: 0 }; inst.def.init(inst.s, w, h); inst.active = true; inst.ended = false; }
      if (isWant) inst.s.mode = want!.mode;
      if (isWant && inst.def.stillRunning?.(x)) inst.ended = false;
      inst.alpha += ((isWant ? 1 : 0) - inst.alpha) * (1 - Math.exp(-dt * 7));
      if (!isWant && inst.alpha < .02) { inst.alpha = 0; inst.active = false; }
      if (inst.active) inst.s.time += dt;
      if (inst.alpha > .01 && (!dom || inst.alpha > dom.alpha)) dom = inst;
    }

    const motion = want && want.id.startsWith("m:") ? want.id.slice(2) : null;
    motions.step(motion ? { id: motion, verdict: want!.verdict, level: want!.level } : null, dt, state === "thinking" ? .6 : .15);

    // Orb: let the motion, or else the dominant layer, tint/pulse it; otherwise hand it back untouched.
    const asked = motion ? motions.style() : null;
    if (asked) { orb.setStyle(asked); styled = true; }
    else if (!motion && dom && dom.def.ctl) { dom.def.ctl(orbProxy, dom.s, dom.s.mode, dom.s.time, dt, o, x); styled = true; }
    else if (styled) { orb.setStyle(null); styled = false; }

    const dim = 1 - .55 * Math.max(dom ? dom.alpha : 0, motions.strength());
    bctx.setTransform(dpr, 0, 0, dpr, 0, 0); bctx.fillStyle = "#050508"; bctx.fillRect(0, 0, w, h); reset(bctx);
    fctx.setTransform(dpr, 0, 0, dpr, 0, 0); fctx.clearRect(0, 0, w, h);
    for (const inst of Object.values(insts)) if (inst.alpha > .01) { paint(bctx, inst, "back", dt, o); paint(fctx, inst, "front", dt, o); }
    reset(fctx); fctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    holo.draw(fctx, w, h, tEnv, o.cx, o.cy);
  }

  function setEnabled(on: boolean) {
    if (on === enabled) return;
    enabled = on;
    back.style.display = front.style.display = on ? "block" : "none";
    // Blended with `screen`, black adds nothing, so the orb is cleared to black and the
    // background layer paints the page colour: the sum is exactly the original look.
    orbCanvas.style.mixBlendMode = on ? "screen" : "normal";
    orb.setClearColor(on ? 0x000000 : 0x050508);
    if (on) { orb.setCameraZ(CAMERA_Z); resize(); last = performance.now(); poll(); clearInterval(poller); poller = window.setInterval(poll, POLL_MS); if (!running) { running = true; requestAnimationFrame(frame); } }
    else { clearInterval(poller); holo.reset(); motions.clear(); verdict = null; castUntil = learnedUntil = lowUntil = quietSince = 0; viewing = false; orb.setLift(HOME_LIFT); posed = false; brainHelpers = 0; previewUntil = 0; orb.setCameraZ(80); orb.setStyle(null); styled = false; tool = null; result = null; hold = null; for (const i of Object.values(insts)) { i.alpha = 0; i.active = false; } }
  }

  window.addEventListener("jarvis-activity-pref", (ev: Event) => setEnabled(!!(ev as CustomEvent).detail));
  fetch("/api/settings/preferences").then((r) => r.json()).then((p) => setEnabled(p.activity !== false)).catch(() => setEnabled(true));

  /** Whether a task animation or the overhead viewer needs the orb itself. */
  const busy = () => enabled && ((!!lastChosen && lastChosen !== "agentSwarm" && lastChosen !== "resultBurst") || posed);

  return { handle, setEnabled, busy, isEnabled: () => enabled };
}

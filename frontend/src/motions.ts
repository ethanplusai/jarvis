/**
 * JARVIS — the orb's motions.
 *
 * Each one is the orb's own particles rearranged (orb.setDeform), so the glow,
 * links and drift are the orb's. This owns the deform: motions cross-fade into
 * one another, and the speaking ripple is laid over the top of whatever is there.
 */
import type { Orb, OrbDeform, OrbStyle } from "./orb";

const TAU = Math.PI * 2, N = 2000;
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const ease = (k: number) => { k = clamp(k); return k * k * (3 - 2 * k); };
const frac = (v: number) => v - Math.floor(v);
const hash = (i: number) => frac(Math.sin(i * 127.1) * 43758.5453);
const H = [1, 2, 3, 4].map((s) => Float32Array.from({ length: N * 2 }, (_, i) => hash(i * 4 + s)));
const GREEN = 0x5dffb0, RED = 0xff5d6c, AMBER = 0xffbe50, VIOLET = 0x7096ff;

type Vec = Float32Array;
/** i: particle, t: seconds on page, c: seconds into this showing, x y z: the live particle (-1..1). */
interface P { i: number; t: number; c: number; x: number; y: number; z: number; verdict: "pass" | "fail" | null; level: number }
type Shape = (p: P, v: Vec) => number;
interface Motion {
  f: Shape;
  reach: number;          // how far it extends sideways, in its own units
  lines?: number;
  electrons?: number;
  color?: (p: P) => number | undefined;
}

export interface Want { id: string; verdict?: "pass" | "fail" | null; level?: number }

/* ── pieces ───────────────────────────────────────────────────────────── */
const set = (v: Vec, x: number, y: number, z: number) => { v[0] = x; v[1] = y; v[2] = z; };
const rotY = (v: Vec, a: number) => { const c = Math.cos(a), s = Math.sin(a), x = v[0], z = v[2]; v[0] = x * c + z * s; v[2] = -x * s + z * c; };
const rotX = (v: Vec, a: number) => { const c = Math.cos(a), s = Math.sin(a), y = v[1], z = v[2]; v[1] = y * c - z * s; v[2] = y * s + z * c; };
const onSphere = (v: Vec, i: number, r = 1) => { const y = 1 - 2 * H[0][i], q = Math.sqrt(1 - y * y), a = H[1][i] * TAU; set(v, Math.cos(a) * q * r, y * r, Math.sin(a) * q * r); };
type Line = number[][];
/** Strokes to lay particles along: each is a list of [x, y] points. */
function pen(...lines: Line[]) {
  const segs: [number[], number[], number, number][] = [];
  let total = 0;
  for (const l of lines) for (let k = 1; k < l.length; k++) { const len = Math.hypot(l[k][0] - l[k - 1][0], l[k][1] - l[k - 1][1]); segs.push([l[k - 1], l[k], total, len]); total += len; }
  return (u: number, v: Vec) => {
    const at = frac(u) * total;
    let lo = 0, hi = segs.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (segs[m][2] <= at) lo = m; else hi = m - 1; }
    const [a, b, from, len] = segs[lo], f = (at - from) / (len || 1);
    set(v, mix(a[0], b[0], f), mix(a[1], b[1], f), 0);
  };
}
const PAGE_FRAME = pen([[-1.35, -1.1], [1.35, -1.1], [1.35, 1], [-1.35, 1], [-1.35, -1.1]], [[-1.35, .68], [1.35, .68]], [[-.8, .84], [.8, .84]]);

/* ── the motions ──────────────────────────────────────────────────────── */
const MOTIONS: Record<string, Motion> = {
  // resting
  I03: { reach: 1.25, lines: .2, f: (p, v) => {
    onSphere(v, p.i, 1.1);
    const w = Math.sin(v[0] * 3 + p.t * .8) + Math.sin(v[1] * 4 - p.t * .55) + Math.sin(v[2] * 3.4 + p.t * .4), k = 1 + w * .06;
    v[0] *= k; v[1] *= k; v[2] *= k; rotY(v, p.t * .09);
    return .25 + Math.max(0, Math.sin(w * 2.2 + p.t)) ** 3 * 2.2;
  } },
  // asleep after a long quiet
  I13: { reach: 2, lines: .12, f: (p, v) => {
    const i = p.i;
    if (i % 40 === 0) { const l = frac(p.t * .12 + H[0][i]); set(v, (H[1][i] - .5) * 2 + Math.sin(p.t + i) * .1, -.8 + l * 2, 0); return (1 - l) * 2.6; }
    const x = (H[0][i] * 2 - 1) * 1.8, z = H[1][i] * 2 - 1;
    set(v, x, -1 + Math.sin(x * 2.4 + p.t * .5) * .1 * (1 + z) + H[2][i] * .2 * (1 - Math.abs(x) / 1.8), z * .5);
    return .42 + .1 * Math.sin(p.t * .5);
  } },
  // thinking
  T01: { reach: 1.25, lines: .9, electrons: .05, f: (p, v) => {
    const n = p.i % 7, a = n / 7 * TAU + p.t * .35;
    onSphere(v, p.i, .26);
    if (n) { v[0] += Math.cos(a) * .95; v[1] += Math.sin(a) * .72; v[2] += Math.sin(a * 2 + p.t) * .4; }
    return .5 + 2.4 * Math.exp(-((frac(p.t * .9 - n * .29) - .5) ** 2) * 40);
  } },
  // deleting a file: everything goes down the funnel
  T03: { reach: 1.45, lines: .3, f: (p, v) => {
    const h = frac(H[0][p.i] - p.t * .22), r = .1 + h * h * 1.35, a = H[1][p.i] * TAU + p.t * (3.4 - h * 2.4);
    set(v, Math.cos(a) * r, -1.15 + h * 2.3, Math.sin(a) * r);
    return 1.9 - h * 1.2;
  } },
  // tests: eight checks light in turn; the colour only ever says what the run reported
  A02: { reach: 1.4, lines: .25, color: (p) => p.verdict === "pass" ? GREEN : p.verdict === "fail" ? RED : undefined, f: (p, v) => {
    const n = p.i % 8, a = Math.PI / 2 - n / 8 * TAU, done = p.verdict ? 9 : (p.c * 1.6) % 10.5 - n - .4;
    onSphere(v, p.i, .22 + (done > 0 && done < .6 ? .1 : 0)); v[0] += Math.cos(a) * 1.15; v[1] += Math.sin(a) * 1.15;
    return done < 0 ? .12 : done < 1 ? 3 : 1.35;
  } },
  // web search: a globe with a scanning meridian
  A04: { reach: 1.25, lines: .25, f: (p, v) => {
    const i = p.i, u = H[0][i] * TAU;
    if (i % 2) { const lat = (i % 14 / 2 - 3) * .42; set(v, Math.cos(lat) * Math.cos(u), Math.sin(lat), Math.cos(lat) * Math.sin(u)); }
    else { const lon = (i % 12 / 2) * Math.PI / 6; set(v, Math.cos(u) * Math.cos(lon), Math.sin(u), Math.cos(u) * Math.sin(lon)); }
    v[0] *= 1.2; v[1] *= 1.2; v[2] *= 1.2; rotY(v, p.t * .5);
    const sweep = Math.sin(p.t * 1.7) * 1.2, hit = Math.exp(-((v[0] - sweep) ** 2) * 30), front = v[2] > 0 ? .35 : 0;
    const x = v[0], y = v[1], c = Math.cos(.25), s = Math.sin(.25); v[0] = x * c - y * s; v[1] = x * s + y * c;
    return .45 + front + hit * 2.4;
  } },
  // reading a page
  A05: { reach: 1.4, lines: .15, f: (p, v) => {
    const i = p.i;
    if (i % 3 === 0) { PAGE_FRAME(H[0][i], v); v[2] = (H[2][i] - .5) * .14; return v[1] > .62 && Math.abs(v[1] - .82) < .03 ? 1.8 : .8; }
    const rows = 11, s = frac(H[1][i] + p.c * .09), row = Math.floor(s * rows), y = .56 - frac(row / rows + p.c * .09) * 1.55, len = .8 + hash(row + 21) * 1.5;
    set(v, -1.2 + H[0][i] * len, y + (H[2][i] - .5) * .035, 0);
    return clamp((y + 1) * 3) * clamp((.6 - y) * 4) * .9;
  } },
  // recalling from memory
  A09: { reach: 1.65, lines: .2, f: (p, v) => {
    const i = p.i, n = i % 7, a = n / 7 * TAU + .3, out = ease(p.c * .8 - n * .25), ex = Math.cos(a) * 1.4 * out, ey = Math.sin(a) * 1.05 * out, lit = Math.floor(p.c * 1.4) % 7 === n;
    if (i % 5 < 2) { onSphere(v, i, .18); v[0] += ex; v[1] += ey; return lit ? 2.6 : .7; }
    if (i % 5 === 2) { onSphere(v, i, .3); return 1.3; }
    const u = H[0][i]; set(v, ex * u, ey * u + Math.sin(u * Math.PI) * .12, 0);
    return lit ? .4 + 2.4 * Math.exp(-((u - frac(p.c * 1.4)) ** 2) * 40) : .3;
  } },
  // building
  A12: { reach: 1.15, lines: .3, f: (p, v) => {
    const i = p.i, layer = i % 7, k = ease(p.c * .85 - layer * .7), a = H[0][i] * TAU, tx = Math.cos(a) * (.95 - layer * .07), tz = Math.sin(a) * (.95 - layer * .07), ty = -1.05 + layer * .34;
    set(v, mix(p.x * 1.6, tx, k), mix(p.y * 1.4 + 1.1, ty, k), mix(p.z, tz, k)); rotY(v, p.t * .25); rotX(v, .22);
    return k < 1 ? .5 : p.c * .85 - layer * .7 < 1.5 ? 2.4 : .9;
  } },
  // the viewer opening: a column fans up to the screen above
  A15: { reach: 1.5, lines: .15, f: (p, v) => {
    const i = p.i, l = frac(H[0][i] + p.c * .35), f = H[1][i] * 2 - 1;
    if (H[3][i] < .45) { onSphere(v, i, .45); v[1] -= .75; return 1.2; }
    set(v, f * (.12 + l * l * 1.45), -.45 + l * 1.5, (H[2][i] - .5) * .2);
    return (1 - l) * 1.6;
  } },
  // near the usage limit: what is left, as liquid
  R05: { reach: 1.1, lines: .2, color: () => AMBER, f: (p, v) => {
    const i = p.i, level = -1 + 2 * clamp(p.level, .06, 1);
    if (i % 3 === 0) { onSphere(v, i, 1.05); return .3; }
    onSphere(v, i, Math.cbrt(H[2][i]));
    const top = level + Math.sin(v[0] * 4 + p.t * 2) * .05, y = -1 + (v[1] + 1) / 2 * (top + 1);
    const w = Math.sqrt(Math.max(0, 1 - y * y)) / Math.max(.2, Math.sqrt(Math.max(0, 1 - v[1] * v[1])));
    v[0] *= w; v[2] *= w; v[1] = y;
    return y > top - .07 ? 2.2 : .9;
  } },
  // a lesson saved: a spark joins and the whole orb lights
  R06: { reach: 1.2, lines: .3, color: () => VIOLET, f: (p, v) => {
    const c = p.c % 6, land = Math.exp(-((c - 2.4) ** 2) * 3), fly = ease(c / 2.2);
    if (p.i % 20 === 0) { onSphere(v, p.i, .1); const q = 1 - fly; v[0] += q * 2.2; v[1] += q * q * 1.6; return c < 2.4 ? 3 : 1; }
    const d = Math.hypot(p.x, p.y, p.z), k = 1 + land * .2 * Math.sin(d * 8 - c * 7);
    set(v, p.x * k, p.y * k, p.z * k);
    return .8 + land * 2.2;
  } },
};

interface Slot { id: string; m: Motion; c: number; k: number; on: boolean; verdict: "pass" | "fail" | null; level: number; s: number }

export function createMotions(orb: Orb) {
  let slots: Slot[] = [];
  let overlay: OrbDeform | null = null, overlayLook: Pick<OrbStyle, "lines" | "brightness"> = {};
  let attached = false, t = 0;
  // Tide rings, the orb's own idle: how far in it is, 0 to 1.
  let tide = 0, resting = false;
  // The orb keeps a reference to this, so changing it changes what is drawn.
  const look: Pick<OrbStyle, "lines" | "brightness"> = {};
  const v = new Float32Array(3), rest = new Float32Array(3);
  const p: P = { i: 0, t: 0, c: 0, x: 0, y: 0, z: 0, verdict: null, level: 1 };

  const deform: OrbDeform = (x, y, z, i, R, out) => {
    let px = x, py = y, pz = z, glow = 1;
    for (const slot of slots) {
      if (slot.k <= 0) continue;
      p.i = i; p.t = t; p.c = slot.c; p.x = x / R; p.y = y / R; p.z = z / R; p.verdict = slot.verdict; p.level = slot.level;
      v[0] = v[1] = v[2] = 0;
      const g = slot.m.f(p, v), k = slot.k, s = slot.s;
      // a trace of each particle's own drift keeps every shape alive
      px = mix(px, v[0] * s + x * .035, k); py = mix(py, v[1] * s + y * .035, k); pz = mix(pz, v[2] * s + z * .035, k);
      glow = mix(glow, g, k);
    }
    if (tide > 0) {   // a soft ring leaves the centre and lifts what it passes
      const r = Math.hypot(px, py, pz), wave = Math.max(0, Math.sin(r * .22 - performance.now() * .0015)) ** 10, swell = 1 + wave * .17 * tide;
      px *= swell; py *= swell; pz *= swell;
      glow *= mix(1, .8 + wave * 2.4, tide);
    }
    if (!overlay) { out[0] = px; out[1] = py; out[2] = pz; return glow; }
    rest[0] = px; rest[1] = py; rest[2] = pz;
    out.set(rest);
    return glow * overlay(px, py, pz, i, R, out);
  };

  function sync(restLines: number) {
    const need = !!overlay || slots.length > 0 || tide > 0;
    let k = 0, lines = restLines;
    for (const slot of slots) { lines = mix(lines, slot.m.lines ?? .2, slot.k); k = Math.max(k, slot.k); }
    look.lines = overlay ? overlayLook.lines : lines;
    look.brightness = overlay ? overlayLook.brightness : mix(1, 1.3, k);
    if (need && !attached) { orb.setDeform(deform, look); attached = true; }
    else if (!need && attached) { orb.setDeform(null); attached = false; }
  }

  return {
    /** The orb as the speaking ripple should see it: its shape goes on top. */
    orbForOverlay: { ...orb, setDeform(fn: OrbDeform | null, over?: Pick<OrbStyle, "lines" | "brightness">) { overlay = fn; overlayLook = over || {}; sync(.15); } } as Orb,

    /** Call every frame with the motion wanted now (or null for the plain orb). */
    step(want: Want | null, dt: number, restLines: number) {
      t += dt;
      const w = window.innerWidth / Math.max(1, window.innerHeight);
      if (want && MOTIONS[want.id]) {
        let top = slots[slots.length - 1];
        if (!top || top.id !== want.id) {
          // one already fading out comes back from where it had got to
          const old = slots.find((s) => s.id === want.id);
          if (old) slots = slots.filter((s) => s !== old);
          top = old ?? { id: want.id, m: MOTIONS[want.id], c: 0, k: 0, on: true, verdict: null, level: 1, s: 16 };
          slots.push(top);
        }
        top.verdict = want.verdict ?? null;
        top.level = want.level ?? top.level;
      }
      for (const slot of slots) {
        const wanted = !!want && slot.id === want.id;
        slot.k = clamp(slot.k + dt / (wanted ? 1.1 : -.9));
        slot.on = wanted;
        slot.c += dt;
        // wide shapes are held to the gap between the command deck's side screens
        slot.s = clamp(14.5 * w / slot.m.reach, 10, 20);
      }
      slots = slots.filter((s) => s.on || s.k > 0);
      sync(restLines);
    },

    /** Call every frame: whether the orb is resting. The rings ease in, and let go quickly. */
    rest(on: boolean, dt: number) {
      resting = on;
      const was = tide;
      tide = clamp(tide + dt / (resting ? 1.5 : -.35));
      if ((was > 0) !== (tide > 0)) sync(.15);
    },

    /** How far the resting rings have eased in, 0 to 1. */
    tideLevel() { return tide; },

    /** The colour and spark rate the current motion asks of the orb, if any. */
    style(): OrbStyle | null {
      const top = slots[slots.length - 1];
      if (!top || !top.on) return null;
      p.verdict = top.verdict;
      const color = top.k > .4 ? top.m.color?.(p) : undefined;
      if (color === undefined && top.m.electrons === undefined) return null;
      return { color, colorRate: .08, electrons: top.m.electrons };
    },

    /** How far an action has taken over, 0 to 1 (resting motions do not count). */
    strength() {
      return slots.reduce((a, s) => (s.id[0] === "I" ? a : Math.max(a, s.k)), 0);
    },

    clear() { slots = []; sync(.15); },
  };
}

export type Motions = ReturnType<typeof createMotions>;

/**
 * The viewer's windows, drawn in the orb's own language: four corner nodes joined by hair
 * links, a tab for the title, and the content as fine strokes. The newest draws itself in;
 * the two before it ease back and fade, holding what they last showed.
 *
 * A window shows a picture of the real screen when there is one. Otherwise it
 * shows a stand-in made of plain shapes: JARVIS is told only the action and the
 * file or site, so a stand-in never contains text that looks like contents.
 */

const TAU = Math.PI * 2;
const clamp = (v: number) => Math.min(1, Math.max(0, v));
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
const ease = (k: number) => { k = clamp(k); return k * k * (3 - 2 * k); };
const out = (k: number) => 1 - (1 - clamp(k)) ** 3;
const hash = (i: number) => { const v = Math.sin(i * 127.1) * 43758.5453; return v - Math.floor(v); };
const blue = (a: number) => `rgba(110,196,255,${clamp(a)})`;
const pale = (a: number) => `rgba(225,242,255,${clamp(a)})`;
const MONO = 'ui-monospace, "Cascadia Mono", Consolas, monospace';

export const W = 960, H = 540;
const BAR = 64, BODY_H = H - BAR;
const FRONT = .84;                 // the newest window's size within the viewer

export type Kind = "browse" | "desktop" | "read" | "code" | "terminal" | "search" | "watch" | "memory";

export interface View {
  kind: Kind;
  verb: string;
  where: string;
  screen: boolean;
  /** Seconds since this window landed. */
  age: number;
  canvas: HTMLCanvasElement;
}

/** The real screen, when there is one to show. */
export interface Picture {
  image: HTMLImageElement;
  cursor: [number, number] | null;
  trail: [number, number][];
  clicks: { x: number; y: number; age: number }[];
}

export function kindOf(verb: string, where: string, screen: boolean): Kind {
  const v = verb.toLowerCase();
  const site = /^[\w-]+(\.[\w-]+)+\//.test(where);
  if (v === "watching") return "watch";
  if (v.includes("command")) return "terminal";
  if (v.includes("edit") || v.includes("writ")) return "code";
  if (v.includes("search")) return "search";
  if (v.includes("brows") || v.includes("page") || v.includes("form") || (v === "reading" && site)) return "browse";
  if (v === "reading") return "read";
  if (v.includes("remember") || v.includes("memory") || v.includes("recall")) return "memory";
  return screen ? "desktop" : "memory";
}

type G = CanvasRenderingContext2D;
const HUES = [(a: number) => `rgba(76,168,232,${clamp(a)})`, pale, (a: number) => `rgba(93,255,176,${clamp(a)})`, (a: number) => `rgba(255,190,80,${clamp(a)})`];
const ORB = HUES[0];
const K = 1.7;   // strokes and specks are drawn heavier than they look, because the viewer is small on screen
const sp = (g: G, x: number, y: number, s: number, a: number, hue = 0) => { g.fillStyle = HUES[hue](a); g.fillRect(x - s * K / 2, y - s * K / 2, s * K, s * K); };
const hair = (g: G, x1: number, y1: number, x2: number, y2: number, a: number, hue = 0, w = 1) => { g.strokeStyle = HUES[hue](a); g.lineWidth = w * K; g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); };
const brackets = (g: G, x: number, y: number, w: number, h: number, l: number, a: number, lw = 2) => {
  g.strokeStyle = pale(a); g.lineWidth = lw * 1.6; g.beginPath();
  g.moveTo(x, y + l); g.lineTo(x, y); g.lineTo(x + l, y); g.moveTo(x + w - l, y); g.lineTo(x + w, y); g.lineTo(x + w, y + l);
  g.moveTo(x + w, y + h - l); g.lineTo(x + w, y + h); g.lineTo(x + w - l, y + h); g.moveTo(x + l, y + h); g.lineTo(x, y + h); g.lineTo(x, y + h - l); g.stroke();
};
const label = (g: G, s: string, x: number, y: number, size: number, col: string, align: CanvasTextAlign, weight: number, spacing: number) => {
  g.font = `${weight} ${size}px ${MONO}`; g.letterSpacing = `${spacing}px`; g.fillStyle = col; g.textAlign = align; g.textBaseline = "alphabetic"; g.fillText(s, x, y); g.letterSpacing = "0px";
};

/* What a window shows, as shapes: rows, outlined blocks, a few nodes. JARVIS is told only the
   action and the file or site, so a stand-in never contains text that looks like contents. */
interface Item { t: "row" | "block" | "pill" | "mark" | "link" | "node" | "ring" | "txt"; x: number; y: number; w?: number; h?: number; tone?: number; a?: number; hue?: number; seed?: number; segs?: [number, number][]; solid?: boolean; x2?: number; y2?: number; r?: number; s?: string; size?: number; p?: number }
function content(kind: Kind, t: number, age: number): Item[] {
  const it: Item[] = [];
  const row = (x: number, y: number, w: number, tone = .7, o: Partial<Item> = {}) => it.push({ t: "row", x, y: y + BAR, w, tone, seed: Math.round(y * 7 + x), ...o });
  const block = (x: number, y: number, w: number, h: number, tone = .5, o: Partial<Item> = {}) => it.push({ t: "block", x, y: y + BAR, w, h, tone, ...o });
  if (kind === "read") {
    row(150, 30, 330, 1, { hue: 1 });
    const at = Math.floor((t * 4) % 11);
    it.push({ t: "mark", x: 140, y: BAR + 82 + at * 34, w: 580, h: 26 });
    for (let i = 0; i < 11; i++) row(150, 90 + i * 34, 520 * (.62 + .38 * hash(i + 3)), .6);
    block(820, 20 + ((t * 30) % 300), 4, 90, .9);
  } else if (kind === "code") {
    const typed = (t * 2.6) % 12;
    for (let r = 0; r < 11 && r <= typed; r++) {
      const indent = [0, 1, 2, 2, 3, 3, 2, 1, 0, 1, 1][r] * 40, full = 150 + 320 * hash(r + 9), len = r + 1 > typed ? full * (typed - r) : full;
      row(76 + indent, 30 + r * 38, Math.max(8, len), .85, { segs: [[.22, 0], [.45, 1], [.2, 2], [.13, 3]] });
      if (r + 1 > typed) block(76 + indent + len + 4, 30 + r * 38, 8, 20, 1, { hue: 1, solid: true });
    }
  } else if (kind === "terminal") {
    it.push({ t: "txt", s: "›", x: 36, y: BAR + 56, size: 30, hue: 2 });
    const tw = Math.min(360, age * 420); row(70, 36, Math.max(8, tw), 1, { hue: 1 });
    if (Math.floor(t * 2) % 2) block(70 + tw + 6, 34, 10, 22, 1, { hue: 1, solid: true });
    const shown = Math.max(0, Math.min(9, Math.floor((age - 1) * 5)));
    for (let r = 0; r < shown; r++) row(40, 92 + r * 38, 200 + 560 * hash(r + 2), .55, { hue: r % 4 === 3 ? 2 : 0 });
  } else if (kind === "search") {
    it.push({ t: "pill", x: 40, y: BAR + 24, w: W - 80, h: 54 });
    row(112, 44, 40 + 220 * ((t * .7) % 1), .8, { hue: 1 });
    for (let r = 0; r < 4; r++) {
      const k = out(age - .8 - r * .35 > 0 ? (age - .8 - r * .35) * 2.5 : 0); if (!k) continue;
      const y = 106 + r * 90, dx = (1 - k) * 60;
      block(40 + dx, y, W - 80, 76, .35, { a: k });
      row(66 + dx, y + 18, 190 + 200 * hash(r), 1, { a: k }); row(66 + dx, y + 46, 420 + 300 * hash(r + 5), .45, { a: k });
    }
  } else if (kind === "browse" || kind === "desktop" || kind === "watch") {
    const s = ((t * 26) % 90) * .5;
    block(40, 26 - s, 430, 40, .5); for (let i = 0; i < 12; i++) row(40, 92 + i * 32 - s, 520 * (.7 + .3 * hash(i)), .55);
    block(600, 26 - s, 300, 220, .35); for (let r = 0; r < 3; r++) block(600, 270 + r * 84 - s, 300, 68, .3);
  } else {   // memory
    const cx = W / 2, cy = 200;
    it.push({ t: "ring", x: cx, y: BAR + cy, r: 50 });
    for (let i = 0; i < 14; i++) {
      const k = out(age * 2 - i * .18); if (!k) continue;
      const x = lerp(cx, cx + Math.cos(i * 2.4) * (90 + 25 * i), k), y = lerp(cy, cy + Math.sin(i * 2.4) * (40 + 13 * i), k);
      it.push({ t: "link", x: cx, y: BAR + cy, x2: x, y2: BAR + y, a: k }); it.push({ t: "node", x, y: BAR + y, a: k, p: i });
    }
  }
  return it;
}

function drawItems(g: G, items: Item[], a: number, t: number) {
  for (const it of items) {
    const va = it.a ?? 1, rev = ease(a * 1.5 - it.y / H * .5);
    if (it.t === "row") {
      const tone = Math.min(1, (it.tone ?? .6) * 1.35) * va * rev;
      let cx = 0, i = 0;
      while (cx < it.w!) {
        const wl = Math.min(14 + hash((it.seed ?? 0) + i * 3) * 46, it.w! - cx), f = cx / it.w!;
        let hue = it.hue ?? 0;
        if (it.segs) { let acc = 0; for (const [share, hh] of it.segs) { acc += share; if (f <= acc) { hue = hh; break; } } }
        if (tone > .02) hair(g, it.x + cx, it.y + 7, it.x + cx + wl, it.y + 7, tone * .8, hue, 1.3);
        cx += wl + 9; i++;
      }
    } else if (it.t === "block") {
      const al = rev * va * (it.tone ?? .5);
      if (it.solid || it.w! < 12) { g.fillStyle = HUES[it.hue ?? 0](.85 * rev * va); g.fillRect(it.x, it.y, it.w!, it.h!); continue; }
      g.strokeStyle = ORB(.5 * al); g.lineWidth = 1.7; g.strokeRect(it.x + .5, it.y + .5, it.w!, it.h!);
      brackets(g, it.x, it.y, it.w!, it.h!, 8, .5 * al, 1.2);
    } else if (it.t === "pill") {
      const e = ease(a * 1.5); g.strokeStyle = ORB(.6 * e); g.lineWidth = 2; g.beginPath(); g.roundRect(it.x, it.y, it.w!, it.h!, it.h! / 2); g.stroke();
      g.beginPath(); g.arc(it.x + 36, it.y + it.h! / 2, 10, 0, TAU); g.moveTo(it.x + 43, it.y + it.h! / 2 + 7); g.lineTo(it.x + 52, it.y + it.h! / 2 + 16); g.stroke();
    } else if (it.t === "mark") { g.fillStyle = ORB(.13 * ease(a)); g.fillRect(it.x, it.y, it.w!, it.h!); sp(g, it.x, it.y + it.h! / 2, 3, .9, 1); }
    else if (it.t === "link") hair(g, it.x, it.y, it.x2!, it.y2!, .35 * (it.a ?? 1) * ease(a), 0, 1.2);
    else if (it.t === "node") sp(g, it.x, it.y, 4 + 2 * Math.abs(Math.sin(t * 2 + (it.p ?? 0))), .5 + .5 * (it.a ?? 1), 1);
    else if (it.t === "ring") { for (let k = 0; k < 3; k++) for (let i = 0; i < 60; i++) { const an = i / 60 * TAU + t * (1 + k * .4), r = it.r! - 10 + k * 12; sp(g, it.x + Math.cos(an) * r, it.y + Math.sin(an) * r, 1.8, .6 * ease(a), k ? 0 : 1); } }
    else if (it.t === "txt") label(g, it.s!, it.x, it.y, it.size!, HUES[it.hue ?? 0](.9 * ease(a)), "left", 700, 0);
  }
}

/** Where a window-picture sits in the body (a window is rarely this shape). */
function fit(image: HTMLImageElement) {
  const s = Math.min(W / image.width, BODY_H / image.height), w = image.width * s, h = image.height * s;
  return { x: (W - w) / 2, y: (BODY_H - h) / 2, w, h };
}

function drawPicture(g: G, p: Picture, pointer: [number, number], t: number) {
  const r = fit(p.image);
  g.drawImage(p.image, r.x, r.y, r.w, r.h);
  const at = ([u, v]: [number, number]): [number, number] => [r.x + u * r.w, r.y + v * r.h];
  p.trail.forEach((point, i) => {
    const [x, y] = at(point);
    g.fillStyle = blue(.45 * (i / p.trail.length));
    g.beginPath(); g.arc(x, y, 3 + (4 * i) / p.trail.length, 0, TAU); g.fill();
  });
  for (const k of p.clicks) {
    const [x, y] = at([k.x, k.y]);
    g.strokeStyle = blue(1 - k.age / .7); g.lineWidth = 4;
    g.beginPath(); g.arc(x, y, 8 + k.age * 70, 0, TAU); g.stroke();
  }
  if (!p.cursor) return;
  const [x, y] = at(pointer);
  g.strokeStyle = blue(.9); g.lineWidth = 3;
  for (let i = 0; i < 4; i++) { g.beginPath(); g.arc(x, y, 32, i * Math.PI / 2 + t, i * Math.PI / 2 + t + .7); g.stroke(); }
  g.fillStyle = "#fff"; g.strokeStyle = "#0a121d"; g.lineWidth = 2; g.beginPath();
  [[0, 0], [0, 28], [7, 21], [13, 32], [19, 29], [13, 18], [22, 18]].forEach(([dx, dy], i) => (i ? g.lineTo(x + dx, y + dy) : g.moveTo(x + dx, y + dy)));
  g.closePath(); g.fill(); g.stroke();
}

/** Paints one whole window onto its own canvas: four corner nodes joined by hair links, a tab for the title, and the content. */
export function paintWindow(view: View, t: number, picture: Picture | null, pointer: [number, number]) {
  const g = view.canvas.getContext("2d")!;
  g.clearRect(0, 0, W, H);
  const e = ease(view.age / .9 * 1.4), l = 56;
  if (picture) {   // the real screen, with the frame laid over it
    g.save(); g.globalAlpha = e; g.translate(0, BAR); g.beginPath(); g.rect(10, 0, W - 20, BODY_H - 10); g.clip(); drawPicture(g, picture, pointer, t); g.restore();
  } else drawItems(g, content(view.kind, t, view.age), view.age / .9 > 1 ? 1 : clamp(view.age / .9), t);
  for (const [x, y, sx, sy] of [[8, 8, 1, 1], [W - 8, 8, -1, 1], [W - 8, H - 8, -1, -1], [8, H - 8, 1, -1]] as const) {
    hair(g, x, y, x + sx * l * e, y, .6, 0, 1.3); hair(g, x, y, x, y + sy * l * e, .6, 0, 1.3); sp(g, x, y, 6, .95 * e, 1);
    for (let i = 0; i < 8; i++) { const an = hash(x + y + i) * TAU + t * .2, r = 6 + hash(i + x) * 16; sp(g, x + Math.cos(an) * r, y + Math.sin(an) * r, 1.3, .45 * e); if (i % 3 === 0) hair(g, x, y, x + Math.cos(an) * r, y + Math.sin(an) * r, .2 * e); }
  }
  for (const [x1, y1, x2, y2] of [[8, 8, W - 8, 8], [8, H - 8, W - 8, H - 8], [8, 8, 8, H - 8], [W - 8, 8, W - 8, H - 8]]) hair(g, x1, y1, x2, y2, .1 * e);
  sp(g, 60, 34, 6, e, 1); hair(g, 60, 34, 90, 34, .6 * e);
  label(g, view.verb.toUpperCase(), 100, 39, 22, pale(.95 * e), "left", 600, 3);
  label(g, view.where, W - 36, 39, 20, ORB(.95 * e), "right", 400, 1);
}

/** The place of the newest window within the viewer. */
const front = { x: (W - W * FRONT) / 2 - 30, y: H - H * FRONT - 8, w: W * FRONT, h: H * FRONT };

/** A point on the real screen, as a place in the viewer (0 to 1 each way). */
export function pointOnViewer(image: HTMLImageElement, [u, v]: [number, number]): [number, number] {
  const r = fit(image);
  return [(front.x + (r.x + u * r.w) * FRONT) / W, (front.y + (BAR + r.y + v * r.h) * FRONT) / H];
}

/** Draws the stack, oldest first. `shut` is 0 to 1: how open the viewer still is. The two before the newest ease back and fade. */
export function drawStack(g: G, views: View[], shut: number) {
  g.clearRect(0, 0, W, H);
  const newest = views[views.length - 1];
  if (!newest) return;
  const k = out(newest.age / .55);
  views.forEach((view, i) => {
    const back = views.length - 1 - i, depth = back === 0 ? 0 : lerp(back - 1, back, k), s = FRONT - depth * .06, fw = W * s, fh = H * s;
    const fx = (W - fw) / 2 + depth * 66 - 30, fy = H - H * FRONT - 8 - depth * 36;
    g.save(); g.globalAlpha = (back ? 1 - depth * .24 : 1) * shut; g.drawImage(view.canvas, fx, fy, fw, fh); g.restore();
  });
}

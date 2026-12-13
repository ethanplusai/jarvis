// @ts-nocheck
/**
 * JARVIS — activity layers around the live orb.
 *
 * Each layer is a small object: a few lines that tint/pulse the real orb
 * (`ctl`), and two draw functions, one for the canvas BEHIND the orb and one
 * for the canvas in FRONT of it. Drawn in the orb's own language: additive
 * glow, soft dots, hairline links, its cool blue. Coding and Files use the real
 * Windows icons of the files being worked on.
 *
 * Plain drawing code over dynamic state, so type checking is off for this file.
 */
import { drawRealIcon, preloadIcons } from "./icons";

const TAU = Math.PI * 2;
const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, k) => a + (b - a) * k;
const ease = (k) => (k < .5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2);
const mod = (n, m) => ((n % m) + m) % m;
const C = { cy: "76,168,232", hi: "110,196,255", bl: "112,150,255", gr: "93,255,176", am: "255,190,80", rd: "255,93,108", wh: "225,242,255" };
const HEX = { gr: 0x5dffb0, am: 0xffbe50, rd: 0xff5d6c, bl: 0x7096ff };
const rgba = (c, a) => `rgba(${c},${a})`;
const MONO = "ui-monospace, Consolas, monospace";

const SPR = {};
function sprite(col) {
  if (SPR[col]) return SPR[col];
  const s = document.createElement("canvas"); s.width = s.height = 48;
  const g = s.getContext("2d"), gr = g.createRadialGradient(24, 24, 0, 24, 24, 24);
  gr.addColorStop(0, `rgba(${col},1)`); gr.addColorStop(.16, `rgba(${col},.85)`); gr.addColorStop(.5, `rgba(${col},.2)`); gr.addColorStop(1, `rgba(${col},0)`);
  g.fillStyle = gr; g.fillRect(0, 0, 48, 48);
  return (SPR[col] = s);
}
function glow(c, x, y, r, col, a = 1) { c.globalAlpha = clamp(a, 0, 1); c.drawImage(sprite(col), x - r, y - r, r * 2, r * 2); c.globalAlpha = 1; }
const lineA = (c, x1, y1, x2, y2, col, a, lw = 1) => { c.strokeStyle = rgba(col, a); c.lineWidth = lw; c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke(); };
function rrect(c, x, y, w, h, r) {
  c.beginPath();
  if (c.roundRect) { c.roundRect(x, y, w, h, r); return; }
  c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
}

// A drawn document, used only until the real icon has loaded (or if there is none).
function docIcon(c, x, y, col, al = 1, sc = 1) {
  c.save(); c.translate(x, y); c.scale(sc, sc); c.globalAlpha = al; c.fillStyle = "rgba(9,20,36,.95)"; c.strokeStyle = rgba(col, .9); c.lineWidth = 1.2;
  c.beginPath(); c.moveTo(-6, -8); c.lineTo(3, -8); c.lineTo(7, -4); c.lineTo(7, 8); c.lineTo(-6, 8); c.closePath(); c.fill(); c.stroke(); c.restore();
}
/** A file's icon: the real Windows one when loaded, else the drawn stand-in. */
function fileIcon(c, ext, x, y, size, alpha = 1) {
  if (drawRealIcon(c, ext, x, y, size, alpha)) return;
  docIcon(c, x, y, C.cy, alpha, size / 22);
}

const CODE_EXTS = ["py", "ts", "js", "json", "md", "html", "css", "txt", "yml", "tsx"];
const FILE_EXTS = ["docx", "pdf", "png", "xlsx", "txt", "csv", "jpg", "md", "pptx", "zip"];
preloadIcons([...CODE_EXTS, ...FILE_EXTS]);
const pick = (a) => a[(Math.random() * a.length) | 0];
const codeExt = (x) => pick(x.exts.code.length ? x.exts.code : CODE_EXTS);
const fileExt = (x) => pick(x.exts.files.length ? x.exts.files : FILE_EXTS);

/* ── 1a. CODING · Code Weave: a rain of real file icons ───────────────────── */
const TESTS = ["test_plan", "test_build", "test_commit", "test_retry", "test_cart", "test_login"];
export const codeWeave = {
  id: "codeWeave", modes: ["Writing", "Testing"],
  init(s, w, h) { const n = Math.max(5, Math.floor(w / 78)); s.d = Array.from({ length: n }, (_, i) => ({ x: (i + .5) * (w / n) + rand(-10, 10), y: rand(-h, 0), v: rand(55, 120), len: 3 + ((Math.random() * 4) | 0), ext: null })); s.res = null; s.resT = -9; s.next = 1; s.log = []; },
  ctl(orb, s, m, t, dt, o, x) {
    if (m === 0) { orb.setStyle({ lines: .6, rate: .08 }); return; }
    if (t > s.next) { s.next = t + 1.4; const ok = Math.random() > .25; s.res = ok ? "gr" : "rd"; s.resT = t; s.log.unshift({ ok, n: (x.lastFile && x.lastFile.name) || TESTS[(Math.random() * TESTS.length) | 0], t }); s.log.length = Math.min(s.log.length, 4); }
    orb.setStyle(t - s.resT < .7 ? { color: HEX[s.res], colorRate: .12, brightness: 1.35, radiusScale: 1.06, rate: .12 } : { colorRate: .06 });
  },
  back(c, w, h, t, dt, s, o, x) {
    for (const d of s.d) {
      if (!d.ext) d.ext = codeExt(x);
      d.y += d.v * dt;
      if (d.y - d.len * 36 > h) { d.y = rand(-160, -20); d.v = rand(55, 120); d.len = 3 + ((Math.random() * 4) | 0); d.ext = codeExt(x); }
      const dim = (y) => (Math.hypot(d.x - o.cx, y - o.cy) < o.R * 1.25 ? .18 : 1);
      lineA(c, d.x, 0, d.x, Math.max(0, d.y - 10), C.cy, .05);
      for (let k = d.len; k >= 0; k--) { const y = d.y - k * 36; if (y < -24 || y > h + 24) continue; fileIcon(c, d.ext, d.x, y, k === 0 ? 30 : 24 - k * 1.2, (k === 0 ? .95 : .5 * (1 - k / d.len)) * dim(y)); }
    }
  },
  front(c, w, h, t, dt, s) {
    if (s.mode !== 1) return; c.font = `11px ${MONO}`; c.textAlign = "left";
    s.log.forEach((l, i) => { c.fillStyle = rgba(l.ok ? C.gr : C.rd, clamp(1 - (t - l.t) / 6, 0, 1) * .9); c.fillText(`${l.ok ? "✓" : "✗"} ${l.n}`, 18, h - 70 - i * 17); });
  },
};

/* ── 1b. CODING · Syntax Stream: an editor types, real icons stream in ───── */
const CODE_LINES = ["def plan_run(spec):", "    steps = split(spec)", "    for s in steps:", "        queue.push(s)", "    return queue", "", "async def build(step):", "    files = await write(step)", "    ok = await test(files)", "    if not ok:", "        return retry(step)", "    return commit(files)"];
export const syntaxStream = {
  id: "syntaxStream", modes: ["Writing", "Testing"],
  init(s) { s.chars = 0; s.tok = []; s.tick = 0; s.row = 0; s.rt = 0; s.res = []; s.flash = 0; s.fc = null; },
  ctl(orb, s, m) { if (m === 0) { orb.setStyle({ lines: .5, brightness: 1 + s.flash * .4, rate: .1 }); s.flash = Math.max(0, s.flash - .04); } else { orb.setStyle(s.flash > .05 ? { color: HEX[s.fc], colorRate: .14, brightness: 1.35, rate: .12 } : { colorRate: .06 }); s.flash = Math.max(0, s.flash - .02); } },
  back(c, w, h, t, dt, s, o, x) {
    const pw = Math.min(w * .31, 360), px = Math.max(18, w * .04), py = h * .14, ph = h * .62, ext = (x.lastFile && x.lastFile.ext) || "py", name = (x.lastFile && x.lastFile.name) || "main.py";
    rrect(c, px, py, pw, ph, 10); c.fillStyle = "rgba(8,16,30,.8)"; c.fill(); c.strokeStyle = rgba(C.cy, .35); c.lineWidth = 1; c.stroke();
    fileIcon(c, ext, px + 20, py + 18, 18, 1); c.font = `12px ${MONO}`; c.textAlign = "left"; c.fillStyle = rgba(C.wh, .85); c.fillText(name, px + 36, py + 22);
    lineA(c, px, py + 34, px + pw, py + 34, C.cy, .18);
    c.font = `12px ${MONO}`;
    if (s.mode === 0) {
      s.chars += dt * 22; const total = CODE_LINES.join("\n").length; if (s.chars > total + 30) { s.chars = 0; s.tok = []; }
      let left = Math.floor(s.chars), row = 0, caret = [px + 16, py + 56];
      for (const line of CODE_LINES) { if (left <= 0) break; const part = line.slice(0, left); left -= line.length + 1; c.fillStyle = rgba(/^(def|async|    (for|if|return)|        return)/.test(line) ? C.hi : C.wh, .9); c.fillText(part, px + 16, py + 56 + row * 17); caret = [px + 16 + part.length * 7.2, py + 56 + row * 17]; row++; }
      if (Math.floor(t * 2) % 2 === 0) { c.fillStyle = rgba(C.wh, .9); c.fillRect(caret[0] + 1, caret[1] - 11, 7, 14); }
      s.tick -= dt; if (s.tick <= 0 && s.chars < total) { s.tick = .13; s.tok.push({ x: caret[0], y: caret[1] - 4, p: 0, sp: rand(.7, 1.1), b: rand(-1, 1) }); }
      s.tok = s.tok.filter((k) => { k.p += k.sp * dt; if (k.p >= 1) { s.flash = Math.min(1, s.flash + .3); return false; } const e = ease(k.p), mx = lerp(k.x, o.cx, .5), my = lerp(k.y, o.cy, .5) - 70 * k.b;
        const X = (1 - e) * (1 - e) * k.x + 2 * (1 - e) * e * mx + e * e * o.cx, Y = (1 - e) * (1 - e) * k.y + 2 * (1 - e) * e * my + e * e * o.cy; fileIcon(c, ext, X, Y, 16 * (1 - e * .5), 1 - e * .7); return true; });
    } else {
      s.rt += dt; if (s.rt > .95) { s.rt = 0; s.row++; if (s.row > TESTS.length + 2) { s.row = 0; s.res = []; } else if (s.row <= TESTS.length) { const ok = Math.random() > .22; s.res[s.row - 1] = ok; s.flash = 1; s.fc = ok ? "gr" : "rd"; } }
      TESTS.forEach((n, i) => { const y = py + 58 + i * 24, done = s.res[i] !== undefined, run = i === s.row && !done; c.fillStyle = rgba(done ? (s.res[i] ? C.gr : C.rd) : C.wh, done ? .95 : .55); c.fillText(`${done ? (s.res[i] ? "✓" : "✗") : run ? "◐▷"[Math.floor(t * 6) % 2] : "·"} ${n}`, px + 16, y); });
    }
  },
};

/* ── 2. BROWSING · Web Tendrils ──────────────────────────────────────────── */
export const webTendrils = {
  id: "webTendrils", modes: ["Browsing", "Reading"],
  init(s) { s.tn = Array.from({ length: 7 }, (_, i) => ({ a: (i / 7) * TAU + rand(-.2, .2), ph: rand(0, 4), L: rand(.9, 1.5), wob: rand(0, 6) })); s.hit = 0; },
  ctl(orb, s, m, t, dt) { s.hit = Math.max(0, s.hit - dt * 2); orb.setStyle({ brightness: 1 + s.hit * .5, rate: .1 }); },
  back(c, w, h, t, dt, s, o) {
    for (const q of s.tn) {
      const cyc = mod(t * .32 + q.ph, 4) / 4, g = cyc < .45 ? ease(cyc / .45) : cyc < .8 ? 1 : 1 - ease((cyc - .8) / .2);
      if (cyc < .02) { q.a += rand(-.35, .35); q.L = rand(.9, 1.5); }
      const ax = Math.cos(q.a), ay = Math.sin(q.a), sx = o.cx + ax * o.R * .9, sy = o.cy + ay * o.R * .9;
      const edge = Math.min(ax > .001 ? (w - o.R * .5 - sx) / ax : 1e9, ax < -.001 ? (o.R * .5 - sx) / ax : 1e9, ay > .001 ? (h - o.R * .4 - sy) / ay : 1e9, ay < -.001 ? (o.R * .4 - sy) / ay : 1e9);
      const len = Math.max(0, Math.min(o.R * (1.0 + q.L * .9), edge)) * g, bend = Math.sin(t * 1.3 + q.wob) * o.R * .5, ex = sx + ax * len + -ay * bend * g, ey = sy + ay * len + ax * bend * g;
      const cx1 = sx + ax * len * .5 + -ay * bend, cy1 = sy + ay * len * .5 + ax * bend;
      c.strokeStyle = rgba(C.hi, .55 * Math.min(1, g * 2)); c.lineWidth = 1.6; c.beginPath(); c.moveTo(sx, sy); c.quadraticCurveTo(cx1, cy1, ex, ey); c.stroke();
      if (g > .05) { c.fillStyle = rgba(C.wh, .95); c.beginPath(); c.arc(ex, ey, 2.4, 0, TAU); c.fill(); }
      if (g > .9) {
        const pw = o.R * .55, ph = pw * .66; rrect(c, ex - pw / 2, ey - ph / 2, pw, ph, 4); c.fillStyle = "rgba(9,20,36,.9)"; c.fill(); c.strokeStyle = rgba(C.cy, .8); c.lineWidth = 1; c.stroke();
        for (let l = 0; l < 3; l++) { c.fillStyle = rgba(C.cy, .5); c.fillRect(ex - pw * .4, ey - ph * .3 + l * ph * .24, pw * (l % 2 ? .5 : .7), 2); }
        if (s.mode === 1) { const p = mod(t * .9 + q.ph, 1), e2 = ease(p), X = (1 - e2) * (1 - e2) * ex + 2 * (1 - e2) * e2 * cx1 + e2 * e2 * sx, Y = (1 - e2) * (1 - e2) * ey + 2 * (1 - e2) * e2 * cy1 + e2 * e2 * sy; c.fillStyle = rgba(C.wh, 1); c.beginPath(); c.arc(X, Y, 3.2, 0, TAU); c.fill(); if (p > .96) s.hit = 1; }
      }
    }
  },
};

/* ── 3. RESEARCH · Radar Sweep ───────────────────────────────────────────── */
export const radarSweep = {
  id: "radarSweep", modes: ["Searching", "Synthesizing"],
  init(s) { s.b = Array.from({ length: 14 }, () => ({ a: rand(0, TAU), r: rand(1.5, 3.1), lit: 0 })); s.pulse = 0; },
  ctl(orb, s, m) { orb.setStyle(s.pulse > .02 ? { color: HEX.gr, colorRate: .1, radiusScale: 1 + s.pulse * .15, rate: .1 } : { colorRate: .05 }); },
  back(c, w, h, t, dt, s, o) {
    c.lineWidth = 1; for (const r of [1.5, 2.2, 2.9]) { c.strokeStyle = rgba(C.cy, .16); c.beginPath(); c.arc(o.cx, o.cy, o.R * r, 0, TAU); c.stroke(); }
    c.strokeStyle = rgba(C.cy, .1); c.beginPath(); c.moveTo(o.cx - w, o.cy); c.lineTo(o.cx + w, o.cy); c.moveTo(o.cx, o.cy - h); c.lineTo(o.cx, o.cy + h); c.stroke();
    const sw = t * 1.1; for (let i = 0; i < 26; i++) { c.fillStyle = rgba(C.hi, .2 * (1 - i / 26)); c.beginPath(); c.moveTo(o.cx, o.cy); c.arc(o.cx, o.cy, o.R * 3.1, sw - i * .035 - .035, sw - i * .035); c.closePath(); c.fill(); }
    for (const b of s.b) {
      const da = mod(sw - b.a, TAU); if (da < .12) b.lit = 1; b.lit = Math.max(0, b.lit - dt * (s.mode ? .1 : .5));
      if (s.mode === 1 && b.lit > .3) { b.r = lerp(b.r, 0, dt * .5 * b.lit); if (b.r < .75) { b.a = rand(0, TAU); b.r = rand(1.5, 3.1); b.lit = 0; s.pulse = 1; } }
      const X = o.cx + Math.cos(b.a) * o.R * b.r, Y = o.cy + Math.sin(b.a) * o.R * b.r;
      if (b.lit > .05) { c.fillStyle = rgba(C.gr, b.lit); c.beginPath(); c.arc(X, Y, 2 + 2 * b.lit, 0, TAU); c.fill();
        if (s.mode === 1) { const k = 7; c.strokeStyle = rgba(C.gr, b.lit); c.lineWidth = 1.3; for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { c.beginPath(); c.moveTo(X + sx * (k + 3), Y + sy * k); c.lineTo(X + sx * k, Y + sy * k); c.lineTo(X + sx * k, Y + sy * (k + 3)); c.stroke(); } c.strokeStyle = rgba(C.gr, b.lit * .35); c.beginPath(); c.moveTo(X, Y); c.lineTo(o.cx, o.cy); c.stroke(); } }
    }
    s.pulse = Math.max(0, s.pulse - dt * 1.4);
  },
};

/* ── 4. FILES · Scanner Beam: real icons and real file names ─────────────── */
const BIN_EXT = ["docx", "png", "xlsx", "py"], BIN_NAME = ["docs", "images", "data", "code"];
const GROUP = { docx: 0, doc: 0, pdf: 0, txt: 0, md: 0, rtf: 0, pptx: 0, png: 1, jpg: 1, jpeg: 1, gif: 1, svg: 1, webp: 1, xlsx: 2, csv: 2, json: 2, sqlite: 2, yml: 2, toml: 2, py: 3, ts: 3, tsx: 3, js: 3, html: 3, css: 3, sh: 3, ps1: 3, bat: 3 };
export const scannerBeam = {
  id: "scannerBeam", modes: ["Reading", "Sorting"],
  init(s) { s.q = []; s.spawn = 0; s.bins = [0, 0, 0, 0]; s.pulse = [0, 0, 0, 0]; s.flash = 0; },
  ctl(orb, s, m, t, dt) { s.flash = Math.max(0, s.flash - dt * 2.5); orb.setStyle({ brightness: 1 + s.flash * .5, lines: .6, rate: .12 }); },
  front(c, w, h, t, dt, s, o, x) {
    const bx = w - Math.max(60, w * .08), by = (i) => h * (.2 + i * .2), lx = Math.max(70, w * .09);
    s.spawn -= dt;
    while (x.fileQueue.length && s.q.length < 4) { const f = x.fileQueue.shift(); s.q.push({ ph: 0, p: 0, ext: f.ext || fileExt(x), name: f.name, g: GROUP[f.ext] ?? 0, y: h * .5 }); }
    if (s.spawn <= 0 && s.q.length < 3) { s.spawn = 2.1; const ext = fileExt(x); s.q.push({ ph: 0, p: 0, ext, name: null, g: GROUP[ext] ?? 0, y: h * .5 }); }
    const cur = s.q[0];
    s.q.forEach((f, i) => {
      const slotY = h * .5 + (i === 0 ? 0 : i * 40 + 14);
      if (i === 0) { f.p += dt;
        if (f.ph === 0) { f.x = lx; f.y = lerp(f.y, h * .5, .1); if (f.p > .9) { f.ph = 1; f.p = 0; } }
        else { const k = ease(clamp(f.p / .9, 0, 1)), tx = s.mode === 0 ? o.cx : bx, ty = s.mode === 0 ? o.cy : by(f.g); f.x = lerp(lx, tx, k); f.y = lerp(h * .5, ty, k) - Math.sin(k * Math.PI) * 40; if (f.p > .9) { if (s.mode === 0) s.flash = 1; else { s.bins[f.g]++; s.pulse[f.g] = 1; } f.dead = true; } }
      } else { f.x = lx; f.y = lerp(f.y || slotY, slotY, .12); }
    });
    s.q = s.q.filter((f) => !f.dead);
    if (cur && cur.ph === 0) { const g = c.createLinearGradient(o.cx, o.cy, lx, h * .5); g.addColorStop(0, rgba(C.hi, .6)); g.addColorStop(1, rgba(C.hi, .15)); c.strokeStyle = g; c.lineWidth = 2 + Math.sin(t * 20); c.beginPath(); c.moveTo(o.cx - o.R * .8, o.cy); c.lineTo(lx + 16, h * .5); c.stroke(); }
    s.q.forEach((f, i) => {
      const sz = i === 0 ? 44 : 32; fileIcon(c, f.ext, f.x, f.y, sz, i === 0 ? 1 : .55);
      if (f.name) { c.font = `11px ${MONO}`; c.textAlign = "center"; c.fillStyle = rgba(C.wh, i === 0 ? .85 : .4); c.fillText(f.name.length > 18 ? f.name.slice(0, 17) + "…" : f.name, f.x, f.y + sz / 2 + 14); }
      if (i === 0 && f.ph === 0) { c.fillStyle = rgba(C.hi, .9); c.fillRect(f.x - 22, f.y - 22 + ((f.p * 2.2) % 1) * 44, 44, 1.6); }
    });
    if (s.mode === 1) for (let i = 0; i < 4; i++) { s.pulse[i] = Math.max(0, s.pulse[i] - dt * 2.4); const k = s.pulse[i];
      glow(c, bx, by(i), 30 + 14 * k, C.cy, .12 + .35 * k); fileIcon(c, BIN_EXT[i], bx, by(i), 34, .8 + .2 * k);
      c.fillStyle = rgba(C.wh, .8); c.font = `11px ${MONO}`; c.textAlign = "center"; c.fillText(`${BIN_NAME[i]} ${s.bins[i]}`, bx, by(i) + 30); }
  },
};

/* ── 5. MEMORY · Neural Bloom ────────────────────────────────────────────── */
export const neuralBloom = {
  id: "neuralBloom", modes: ["Recall", "Absorb"],
  init(s) { s.br = Array.from({ length: 7 }, (_, i) => ({ a: (i / 7) * TAU + rand(-.15, .15), ph: i * .55, subs: [rand(.5, 1), rand(-1, -.5)].map((d) => ({ d, len: rand(.5, .9) })) })); s.flash = 0; },
  ctl(orb, s, m, t, dt) { s.flash = Math.max(0, s.flash - dt * 1.4); orb.setStyle({ brightness: 1 + s.flash * .5, color: m && s.flash > .1 ? HEX.am : undefined, colorRate: .08, rate: .1 }); },
  front(c, w, h, t, dt, s, o) {
    for (const b of s.br) {
      const cyc = mod(t * .22 + b.ph, 1), g = s.mode === 0 ? (cyc < .5 ? ease(cyc / .5) : cyc < .85 ? 1 : 1 - ease((cyc - .85) / .15)) : (cyc < .3 ? ease(cyc / .3) : 1 - ease((cyc - .3) / .7));
      const ax = Math.cos(b.a), ay = Math.sin(b.a), sx = o.cx + ax * o.R * .85, sy = o.cy + ay * o.R * .85, L = o.R * 1.5 * g, mx = sx + ax * L * .6 + -ay * 10 * Math.sin(t + b.ph), my = sy + ay * L * .6 + ax * 10 * Math.sin(t + b.ph), ex = sx + ax * L, ey = sy + ay * L;
      c.strokeStyle = rgba(s.mode === 1 ? C.am : C.hi, .55 * Math.min(1, g * 1.5)); c.lineWidth = 1.6; c.beginPath(); c.moveTo(sx, sy); c.quadraticCurveTo(mx, my, mx + (ex - mx) * .6, my + (ey - my) * .6); c.stroke(); c.lineTo(ex, ey); c.stroke();
      for (const sb of b.subs) { const a2 = b.a + sb.d * .9, l2 = o.R * 1.0 * sb.len * clamp(g * 1.4 - .3, 0, 1); if (l2 > 1) { c.strokeStyle = rgba(C.hi, .4); c.lineWidth = 1.1; c.beginPath(); c.moveTo(mx, my); c.lineTo(mx + Math.cos(a2) * l2, my + Math.sin(a2) * l2); c.stroke(); c.fillStyle = rgba(C.wh, .9 * g); c.beginPath(); c.arc(mx + Math.cos(a2) * l2, my + Math.sin(a2) * l2, 2.6, 0, TAU); c.fill(); } }
      if (g > .05) { c.fillStyle = rgba(C.wh, .95); c.beginPath(); c.arc(ex, ey, 3, 0, TAU); c.fill(); }
      const pulse = mod(t * (s.mode === 0 ? .9 : .5) + b.ph, 1);
      if (g > .6 && (s.mode === 0 ? pulse > .15 : true)) { const k = s.mode === 0 ? pulse : 1 - g; c.fillStyle = rgba(s.mode ? C.am : C.wh, 1); c.beginPath(); c.arc(lerp(ex, sx, k), lerp(ey, sy, k), 3, 0, TAU); c.fill(); if (k > .93) s.flash = Math.max(s.flash, .8); }
    }
  },
};

/* ── 6. VOICE · Spectrum Filaments (his voice, and yours) ────────────────── */
export const spectrumFilaments = {
  id: "spectrumFilaments", modes: ["Listening", "Speaking"],
  init(s) { s.v = new Float32Array(72); s.data = null; },
  ctl(orb, s, m, t, dt, o, x) { orb.setStyle(null); },
  front(c, w, h, t, dt, s, o, x) {
    const N = s.v.length, inward = s.mode === 0, au = x.audio, level = au ? au.level : 0, env = (Math.sin(t * 1.3) + Math.sin(t * 2.9 + 1) + 2.2) / 4.4;
    let bins = null; if (!inward && au && au.analyser) { if (!s.data || s.data.length !== au.analyser.frequencyBinCount) s.data = new Uint8Array(au.analyser.frequencyBinCount); au.analyser.getByteFrequencyData(s.data); bins = s.data; }
    for (let i = 0; i < N; i++) { let tg; if (inward) tg = clamp(level * 7, 0, 1) * (.35 + .65 * Math.abs(Math.sin(i * .7 + t * 5) * Math.sin(i * .31 - t * 3.1))); else if (bins) tg = bins[Math.floor((i / N) * bins.length * .6)] / 255; else tg = (.25 + .75 * env) * (.5 + .5 * Math.sin((i / N) * TAU * 3 - t * 6)); s.v[i] = lerp(s.v[i], tg, .25); }
    c.globalCompositeOperation = "lighter"; const r0 = o.R * 1.3, rOut = o.R * 2.9, tips = [];
    for (let i = 0; i < N; i++) {
      const a = (i / N) * TAU - Math.PI / 2 + t * (inward ? -.05 : .07), v = s.v[i], base = inward ? rOut : r0, tip = inward ? rOut - v * (rOut - r0 * 1.05) : r0 + v * o.R * 1.55, bend = Math.sin(t * .8 + i * .4) * o.R * .1 * (.3 + v);
      const bx = o.cx + Math.cos(a) * base, by = o.cy + Math.sin(a) * base, tx = o.cx + Math.cos(a) * tip - Math.sin(a) * bend, ty = o.cy + Math.sin(a) * tip + Math.cos(a) * bend, mx = (bx + tx) / 2 - Math.sin(a) * bend * .6, my = (by + ty) / 2 + Math.cos(a) * bend * .6;
      c.strokeStyle = rgba(C.cy, .16 + .4 * v); c.lineWidth = 1; c.beginPath(); c.moveTo(bx, by); c.quadraticCurveTo(mx, my, tx, ty); c.stroke();
      glow(c, tx, ty, 3.5 + 6 * v, inward ? C.hi : C.wh, .35 + .65 * v); tips.push([tx, ty, v]);
    }
    for (let i = 0; i < N; i++) { const a = tips[i], b = tips[(i + 1) % N]; lineA(c, a[0], a[1], b[0], b[1], C.cy, .05 + .22 * Math.min(a[2], b[2])); }
    c.globalCompositeOperation = "source-over";
  },
};

/* ── 7. THINKING · Neural Cascade ────────────────────────────────────────── */
export const neuralCascade = {
  id: "neuralCascade", modes: ["Thinking", "Deep reasoning"],
  init(s) { s.sig = []; s.next = 0; s.lit = {}; s.flash = 0; },
  shells(deep) { return deep ? [[10, 1.4], [14, 1.9], [18, 2.4], [22, 2.9]] : [[10, 1.45], [14, 2.0], [18, 2.55]]; },
  pos(o, shell, i, t, deep) { const [n, rr] = this.shells(deep)[shell], a = (i / n) * TAU + t * (shell % 2 ? -.05 : .07) + shell * .4, r = o.R * rr * (1 + .03 * Math.sin(t * .8 + i * 2.1 + shell)); return [o.cx + Math.cos(a) * r, o.cy + Math.sin(a) * r * .92]; },
  ctl(orb, s, m, t, dt) { s.flash = Math.max(0, s.flash - dt * 2); orb.setStyle({ brightness: 1 + s.flash * .5 + (m ? .15 : 0), lines: m ? 1 : .8, electrons: m ? .04 : undefined, speed: m ? 1.6 : 1, rate: .1 }); },
  front(c, w, h, t, dt, s, o) {
    const deep = s.mode === 1, sh = this.shells(deep), L = sh.length; c.globalCompositeOperation = "lighter";
    for (const k of Object.keys(s.lit)) { s.lit[k] -= dt * 1.5; if (s.lit[k] < .02) delete s.lit[k]; }
    const lit = (k, i) => s.lit[k + "_" + i] || 0;
    for (let k = 0; k < L - 1; k++) { const n = sh[k][0], m2 = sh[k + 1][0]; for (let i = 0; i < n; i++) { const p = this.pos(o, k, i, t, deep), base = Math.round((i / n) * m2); for (let d = -1; d <= 1; d++) { const j = mod(base + d, m2), q = this.pos(o, k + 1, j, t, deep); lineA(c, p[0], p[1], q[0], q[1], C.cy, .05 + .4 * Math.max(lit(k, i), lit(k + 1, j))); } } }
    s.next -= dt;
    if (s.next <= 0) { s.next = deep ? .17 : .7; let i = (Math.random() * sh[L - 1][0]) | 0; const path = []; for (let k = L - 1; k >= 0; k--) { path.push([k, i]); if (k > 0) i = mod(Math.round((i / sh[k][0]) * sh[k - 1][0]) + ((Math.random() * 3) | 0) - 1, sh[k - 1][0]); } s.sig.push({ path, p: 0, sp: deep ? 2 : 1.25, hit: -1 }); }
    for (let k = 0; k < L; k++) for (let i = 0; i < sh[k][0]; i++) { const p = this.pos(o, k, i, t, deep), l = lit(k, i); glow(c, p[0], p[1], 5 + 9 * l, C.hi, .3 + .7 * l); }
    s.sig = s.sig.filter((g) => {
      g.p += g.sp * dt; const seg = Math.floor(g.p); if (seg > g.hit && seg < g.path.length) { g.hit = seg; s.lit[g.path[seg][0] + "_" + g.path[seg][1]] = 1; }
      if (g.p >= g.path.length) { s.flash = 1; return false; }
      const cur = g.path[Math.min(seg, g.path.length - 1)], a = this.pos(o, cur[0], cur[1], t, deep), nxt = g.path[seg + 1], b = nxt ? this.pos(o, nxt[0], nxt[1], t, deep) : [o.cx, o.cy], f = ease(g.p - seg);
      const X = lerp(a[0], b[0], f), Y = lerp(a[1], b[1], f); lineA(c, a[0], a[1], X, Y, C.wh, .4, 1.4); glow(c, X, Y, 9, C.wh, .95); return true;
    });
    c.globalCompositeOperation = "source-over";
  },
};

/* ── 8. LONG BUILDS · Lattice Build ──────────────────────────────────────── */
function icosphere() {
  const g = (1 + Math.sqrt(5)) / 2; const v = [[-1, g, 0], [1, g, 0], [-1, -g, 0], [1, -g, 0], [0, -1, g], [0, 1, g], [0, -1, -g], [0, 1, -g], [g, 0, -1], [g, 0, 1], [-g, 0, -1], [-g, 0, 1]].map((p) => { const l = Math.hypot(p[0], p[1], p[2]); return p.map((x) => x / l); });
  const f = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  const mid = new Map(), mp = (a, b) => { const k = a < b ? a + "_" + b : b + "_" + a; if (mid.has(k)) return mid.get(k); const m = [(v[a][0] + v[b][0]) / 2, (v[a][1] + v[b][1]) / 2, (v[a][2] + v[b][2]) / 2], l = Math.hypot(m[0], m[1], m[2]); v.push(m.map((x) => x / l)); mid.set(k, v.length - 1); return v.length - 1; };
  const faces = []; for (const [a, b, c] of f) { const ab = mp(a, b), bc = mp(b, c), ca = mp(c, a); faces.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]); }
  const E = new Set(); for (const [a, b, c] of faces) for (const [x, y] of [[a, b], [b, c], [c, a]]) E.add(x < y ? x + "_" + y : y + "_" + x);
  return { v, edges: [...E].map((k) => k.split("_").map(Number)) };
}
const ICO = icosphere();
export const latticeBuild = {
  id: "latticeBuild", modes: ["Auto"], linger: 2.6,
  init(s) { s.p = 0; s.pulse = 0; s.finished = false; s.th = ICO.edges.map(([a, b]) => ((ICO.v[a][1] + ICO.v[b][1]) / 2 + 1) / 2 * .86 + Math.random() * .1); },
  onEnd(s) { s.finished = true; },
  ctl(orb, s, m, t, dt) { const done = s.p >= 1; s.pulse = Math.max(0, s.pulse - dt * 1.4); orb.setStyle({ color: done ? HEX.gr : undefined, colorRate: .08, brightness: .8 + s.p * .45 + s.pulse * .4, speed: .8 + s.p * .7, rate: .08 }); },
  front(c, w, h, t, dt, s, o) {
    // Climbs steadily to 94% while the run is going; closing the lattice is what "finished" looks like.
    if (s.finished) { if (s.p < 1) { s.p = Math.min(1, s.p + dt * .9); if (s.p >= 1) s.pulse = 1; } } else s.p = Math.min(.94, s.p + dt / 22);
    const yaw = t * .25, pitch = .3, R = o.R * 1.75, cy = Math.cos(pitch), sy = Math.sin(pitch), done = s.p >= 1, col = done ? C.gr : s.p > .7 ? "92,212,255" : C.hi;
    const P = ICO.v.map(([x, y, z]) => { const x1 = x * Math.cos(yaw) + z * Math.sin(yaw), z1 = -x * Math.sin(yaw) + z * Math.cos(yaw), y2 = y * cy - z1 * sy, z2 = y * sy + z1 * cy; return [o.cx + x1 * R, o.cy + y2 * R, (z2 + 1) / 2]; });
    c.globalCompositeOperation = "lighter"; const vl = new Float32Array(P.length);
    ICO.edges.forEach(([a, b], i) => { const f = clamp((s.p - s.th[i]) / .1, 0, 1); if (f <= 0) return; vl[a] = 1; if (f >= 1) vl[b] = 1; const A = P[a], B = P[b], X = lerp(A[0], B[0], ease(f)), Y = lerp(A[1], B[1], ease(f)), d = (A[2] + B[2]) / 2; lineA(c, A[0], A[1], X, Y, col, .12 + .5 * d); if (f < 1) glow(c, X, Y, 7, C.wh, .9); });
    P.forEach((p, i) => { if (vl[i]) glow(c, p[0], p[1], 3 + 6 * p[2], col, .35 + .65 * p[2]); });
    if (s.pulse > 0) { c.strokeStyle = rgba(C.gr, s.pulse * .7); c.lineWidth = 2; c.beginPath(); c.arc(o.cx, o.cy, R + (1 - s.pulse) * h * .3, 0, TAU); c.stroke(); }
    c.globalCompositeOperation = "source-over"; c.fillStyle = rgba(C.wh, .8); c.font = "600 12px system-ui"; c.textAlign = "center"; c.fillText(done ? "Done" : `Building  ${Math.round(s.p * 100)}%`, o.cx, h - 28);
  },
};

/* ── 9. DESKTOP · Tethered Cursor ────────────────────────────────────────── */
export const tetheredCursor = {
  id: "tetheredCursor", modes: ["Mouse", "Typing"],
  init(s, w, h) { s.x = w * .25; s.y = h * .3; s.sx = s.x; s.sy = s.y; s.tx = s.x; s.ty = s.y; s.k = 1; s.wp = 0; s.trail = []; s.bursts = []; s.chars = 0; s.stage = "idle"; s.stt = 0; s.lit = {}; s.spark = []; s.tkey = ""; s.kind = ""; },
  ctl(orb) { orb.setStyle({ radiusScale: .8, brightness: .9, lines: .6 }); },
  front(c, w, h, t, dt, s, o) {
    const nodes = [[.16, .24], [.8, .22], [.5, .5], [.2, .64], [.82, .64]], field = { x: w * .3, y: h * .86, wd: w * .4, n: 24 }; c.globalCompositeOperation = "lighter";
    for (const k of Object.keys(s.lit)) { s.lit[k] -= dt * .7; if (s.lit[k] < .02) delete s.lit[k]; }
    nodes.forEach((n, i) => { const X = w * n[0], Y = h * n[1], l = s.lit["n" + i] || 0; for (let d = 0; d < 8; d++) { const a = (d / 8) * TAU + t * .3; glow(c, X + Math.cos(a) * 11, Y + Math.sin(a) * 11, 3.5, C.cy, .18 + .6 * l); } glow(c, X, Y, 5 + 7 * l, C.hi, .25 + .7 * l); });
    for (let i = 0; i < field.n; i++) glow(c, field.x + (i / (field.n - 1)) * field.wd, field.y, 3.5, i < s.chars ? C.wh : C.cy, i < s.chars ? .95 : .22);
    const go = (X, Y, kind, key) => { s.sx = s.x; s.sy = s.y; s.tx = X; s.ty = Y; s.k = 0; s.stage = "move"; s.kind = kind; s.tkey = key; };
    if (s.k < 1) { s.k = Math.min(1, s.k + dt); const e = ease(s.k); s.x = lerp(s.sx, s.tx, e) + Math.sin(e * Math.PI) * 20; s.y = lerp(s.sy, s.ty, e) - Math.sin(e * Math.PI) * 16; if (s.k >= 1) { s.bursts.push({ x: s.tx, y: s.ty, l: 1 }); s.lit[s.tkey] = 1; s.stt = 0; if (s.kind === "field") { s.stage = "type"; s.chars = 0; } else s.stage = "idle"; } }
    else { s.stt += dt;
      if (s.stage === "type") { const n = Math.min(field.n, Math.floor(s.stt * 9)); if (n > s.chars) { s.chars = n; for (let q = 0; q < 5; q++) s.spark.push({ x: s.x, y: s.y, vx: rand(-40, 40), vy: rand(-60, -10), l: 1 }); } if (s.stt > field.n / 9 + .9) { s.stage = "idle"; s.stt = 0; s.chars = 0; } }
      else if (s.stt > .55) { if (s.mode === 1 && s.wp % 3 === 2) go(field.x + 4, field.y, "field", "field"); else { const i = s.wp % nodes.length; go(w * nodes[i][0], h * nodes[i][1], "node", "n" + i); } s.wp++; } }
    s.trail.push([s.x, s.y]); if (s.trail.length > 26) s.trail.shift();
    const dx = s.x - o.cx, dy = s.y - o.cy, dist = Math.hypot(dx, dy) || 1, sag = Math.sin(t * 1.3) * dist * .08, nx = -dy / dist, ny = dx / dist, sx = o.cx + dx / dist * o.R * .9, sy2 = o.cy + dy / dist * o.R * .9, mx = (sx + s.x) / 2 + nx * sag, my = (sy2 + s.y) / 2 + ny * sag;
    const at = (k) => [(1 - k) * (1 - k) * sx + 2 * (1 - k) * k * mx + k * k * s.x, (1 - k) * (1 - k) * sy2 + 2 * (1 - k) * k * my + k * k * s.y];
    c.strokeStyle = rgba(C.cy, .16); c.lineWidth = 1; c.beginPath(); c.moveTo(sx, sy2); c.quadraticCurveTo(mx, my, s.x, s.y); c.stroke();
    for (let i = 0; i < 28; i++) { const p = at(i / 27); glow(c, p[0], p[1], 2.8, C.hi, .22 + .3 * Math.sin(i * .5 - t * 6) * .5 + .15); }
    const pp = at(mod(t * .7, 1)); glow(c, pp[0], pp[1], 9, C.wh, .95);
    for (let i = 0; i < s.trail.length; i++) { const k = i / s.trail.length; glow(c, s.trail[i][0], s.trail[i][1], 2 + 6 * k, C.hi, k * .55); }
    s.bursts = s.bursts.filter((b) => { b.l -= dt * 1.3; if (b.l <= 0) return false; for (let d = 0; d < 16; d++) { const a = (d / 16) * TAU; glow(c, b.x + Math.cos(a) * (1 - b.l) * 34, b.y + Math.sin(a) * (1 - b.l) * 34, 4, C.wh, b.l * .9); } return true; });
    s.spark = s.spark.filter((p) => { p.l -= dt * 2; if (p.l <= 0) return false; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 90 * dt; glow(c, p.x, p.y, 4, C.wh, p.l); return true; });
    glow(c, s.x, s.y, 14, C.hi, .9); c.globalCompositeOperation = "source-over"; c.fillStyle = rgba(C.wh, 1); c.beginPath(); c.moveTo(s.x, s.y); c.lineTo(s.x, s.y + 15); c.lineTo(s.x + 4, s.y + 11.5); c.lineTo(s.x + 7, s.y + 17.5); c.lineTo(s.x + 9, s.y + 16.5); c.lineTo(s.x + 6, s.y + 10.5); c.lineTo(s.x + 10.5, s.y + 10.5); c.closePath(); c.fill();
  },
};

/* ── 10. RESULT · Task Result Burst ──────────────────────────────────────── */
export const resultBurst = {
  id: "resultBurst", modes: ["Success", "Needs you", "Error"],
  init(s) { s.t0 = null; s.sp = []; s.fired = false; },
  ctl(orb, s, m, t) { const e = s.t0 === null ? 9 : t - s.t0;
    if (m === 0) orb.setStyle({ color: HEX.gr, colorRate: .12, radiusScale: 1 + Math.max(0, 1 - e) * .25, brightness: 1.2, rate: .1 });
    else if (m === 1) orb.setStyle({ color: HEX.am, colorRate: .08, radiusScale: 1 + .06 * Math.sin(t * 4), brightness: 1 + .3 * Math.sin(t * 4), rate: .1 });
    else orb.setStyle({ color: HEX.rd, colorRate: .15, shake: e < 1.2 ? 8 : 1.2, brightness: .8 + .4 * Math.random(), speed: 2, rate: .1 }); },
  front(c, w, h, t, dt, s, o) {
    if (s.t0 === null) s.t0 = t; const e = t - s.t0, R = o.R;
    if (s.mode === 0) {
      for (let i = 0; i < 3; i++) { const k = clamp((e - i * .22) / 1.5, 0, 1); if (k > 0 && k < 1) { c.strokeStyle = rgba(C.gr, (1 - k) * .8); c.lineWidth = 3 * (1 - k) + 1; c.beginPath(); c.arc(o.cx, o.cy, R + ease(k) * h * .45, 0, TAU); c.stroke(); } }
      if (!s.fired && e > .05) { s.fired = true; for (let i = 0; i < 46; i++) { const a = rand(0, TAU), v = rand(60, 190); s.sp.push({ x: o.cx, y: o.cy, vx: Math.cos(a) * v, vy: Math.sin(a) * v, l: 1 }); } }
      s.sp = s.sp.filter((p) => { p.l -= dt * .9; if (p.l <= 0) return false; p.vy += 40 * dt; p.x += p.vx * dt; p.y += p.vy * dt; c.fillStyle = rgba(mod(Math.floor(p.x), 3) ? C.gr : C.wh, p.l); c.fillRect(p.x, p.y, 2.4, 2.4); return true; });
    } else if (s.mode === 1) {
      for (let i = 0; i < 4; i++) { const k = mod(t * .45 + i / 4, 1); c.strokeStyle = rgba(C.am, k * .7); c.lineWidth = 2; c.beginPath(); c.arc(o.cx, o.cy, R + (1 - k) * h * .38, 0, TAU); c.stroke(); }
      c.fillStyle = rgba(C.wh, .95); c.font = "700 30px system-ui"; c.textAlign = "center"; c.fillText("!", o.cx, o.cy + 11); c.fillStyle = rgba(C.am, .9); c.font = "12px system-ui"; c.fillText("waiting on you", o.cx, h - 28);
    } else {
      for (let i = 0; i < 5; i++) { const y = ((t * 90 + i * 53) % h); c.fillStyle = rgba(C.rd, .08); c.fillRect(0, y, w, 2); }
      if (Math.random() < .2 && e < 2.5) { c.fillStyle = rgba(C.rd, .22); c.fillRect(rand(0, w * .6), rand(0, h), rand(30, w * .4), rand(2, 8)); }
      c.fillStyle = rgba(C.rd, .95); c.font = `600 12px ${MONO}`; c.textAlign = "center"; c.fillText("ERROR 1 · run failed", o.cx, h - 28);
    }
  },
};

/* ── BACKGROUND · Circuit Traces (always on, dims while an activity plays) ─ */
export const circuitEnv = {
  init(s, w, h) {
    s.tr = []; const cx = w / 2, cy = h / 2;
    for (let i = 0; i < 18; i++) { const e = (Math.random() * 4) | 0; let x = e === 0 ? rand(0, w) : e === 1 ? w : e === 2 ? rand(0, w) : 0, y = e === 0 ? 0 : e === 1 ? rand(0, h) : e === 2 ? h : rand(0, h), horiz = Math.random() < .5; const pts = [[x, y]]; let n = 0;
      while (n < 10 && Math.hypot(x - cx, y - cy) > Math.min(w, h) * .3) { if (horiz) x += (cx + rand(-40, 40) - x) * rand(.25, .6); else y += (cy + rand(-40, 40) - y) * rand(.25, .6); pts.push([x, y]); horiz = !horiz; n++; }
      const seg = []; let len = 0; for (let k = 1; k < pts.length; k++) { const l = Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]); seg.push(l); len += l; } s.tr.push({ pts, seg, len, p: rand(0, 1), sp: rand(.05, .12) }); }
  },
  draw(c, w, h, t, dt, s, dim, boost) {
    const k = dim * (boost ? 1.8 : 1); c.globalCompositeOperation = "lighter";
    for (const tr of s.tr) {
      c.strokeStyle = rgba(C.cy, .08 * dim); c.lineWidth = 1; c.beginPath(); tr.pts.forEach((p, i) => (i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1]))); c.stroke();
      for (const p of tr.pts) { c.fillStyle = rgba(C.cy, .14 * dim); c.beginPath(); c.arc(p[0], p[1], 2.2, 0, TAU); c.fill(); }
      tr.p = (tr.p + tr.sp * dt * (boost ? 1.8 : 1)) % 1;
      for (let tl = 0; tl < 6; tl++) { let d = mod(tr.p - tl * .012, 1) * tr.len, i = 0; while (i < tr.seg.length - 1 && d > tr.seg[i]) { d -= tr.seg[i]; i++; } const f = tr.seg[i] ? d / tr.seg[i] : 0, a = tr.pts[i], b = tr.pts[i + 1] || a; glow(c, lerp(a[0], b[0], f), lerp(a[1], b[1], f), 5 - tl * .6, C.hi, (1 - tl / 6) * .7 * Math.min(1, k)); }
    }
    c.globalCompositeOperation = "source-over";
  },
};

/* ── BACKGROUND · Sphere ─────────────────────────────────────────────────── */
// The whole scene is the inside of one huge holographic sphere: its wall fills
// the window, closes overhead and comes down to a single ring on the floor, in
// the same perspective as the floor grid. It is cleared away behind the orb.
const SR = 10, EYE = 2, MID = 2.5, BACK = 6;   // radius, eye and centre height, how far ahead the centre is
export const sphere = {
  draw(c, w, h, t, dim, cx) {
    const hor = h * .66, F = h * .366;           // the floor grid's horizon
    const ox = cx, oy = h * .39, clear = h * .27;
    const ink = (al) => `rgba(76,168,232,${Math.min(1, al * dim)})`, lamp = (al) => `rgba(170,230,255,${Math.min(1, al * dim)})`;
    // latitude f, longitude l (0 = straight ahead) -> screen x, y, depth
    const P = (f, l) => {
      const X = SR * Math.cos(f) * Math.sin(l), Y = MID + SR * Math.sin(f), Z = BACK + SR * Math.cos(f) * Math.cos(l);
      return [cx + F * X / Math.max(Z, .01), hor - F * (Y - EYE) / Math.max(Z, .01), Z];
    };
    const shade = (x, y, Z) => {
      if (x < -w * .2 || x > w * 1.2 || y < -h * .2) return 0;
      const k = Math.min(1, Math.max(0, (Math.hypot(x - ox, y - oy) - clear * .9) / (clear * .85)));
      return Math.min(1.5, Math.max(.6, 11 / Z)) * k * k;   // nearer wall reads brighter
    };
    const run = (pts, al, wd) => {
      c.lineWidth = wd;
      for (let k = 1; k < pts.length; k++) {
        const p = pts[k - 1], q = pts[k]; if (p[2] < 1.2 || q[2] < 1.2) continue;
        const v = al * shade((p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2); if (v < .006) continue;
        c.strokeStyle = ink(v); c.beginPath(); c.moveTo(p[0], p[1]); c.lineTo(q[0], q[1]); c.stroke();
      }
    };
    const dot = (x, y, r, col) => { c.fillStyle = col; c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill(); };
    const FOOT = -Math.asin(MID / SR), SPAN = Math.PI * .86, STEP = Math.PI / 14;
    const ring = (f, n) => Array.from({ length: n + 1 }, (_, k) => P(f, -SPAN + 2 * SPAN * k / n));

    c.globalCompositeOperation = "lighter";
    const lats = [8, 20, 32, 44, 56, 68, 79].map((d) => d * Math.PI / 180).concat(-.06);
    for (const f of lats) run(ring(f, 120), .24, 1);
    // meridians, turning very slowly, from the floor up to the crown
    const turn = (t * .012) % STEP;
    for (let l = -SPAN + turn; l <= SPAN; l += STEP) {
      run(Array.from({ length: 61 }, (_, k) => P(FOOT + (1.5 - FOOT) * k / 60, l)), .22, 1);
      for (const f of lats) {
        const p = P(f, l); if (p[2] < 1.2) continue;
        const v = shade(p[0], p[1], p[2]), twinkle = Math.max(0, Math.sin(t * .5 + l * 7 + f * 11)) ** 18;
        if (v > .05) dot(p[0], p[1], 1.2 + twinkle * 1.4, lamp((.3 + twinkle * .6) * v));
      }
    }
    // two structural bands with lights travelling along them
    for (const [i, f] of [.26, .87].entries()) {
      run(ring(f, 120), .34, 1.4); run(ring(f + .035, 120), .16, 1);
      for (let m = 0; m < 3; m++) {
        const head = ((t * (i ? -.012 : .016) + m / 3) % 1 + 1) % 1, dir = i ? -1 : 1;
        for (let k = 0; k < 20; k++) {
          const u = head - dir * k * .004; if (u < 0 || u > 1) continue;
          const p = P(f, -SPAN + 2 * SPAN * u); if (p[2] < 1.2) continue;
          dot(p[0], p[1], 1.9 - k * .07, lamp((1 - k / 20) * .55 * shade(p[0], p[1], p[2])));
        }
      }
    }
    // where the wall meets the floor
    const foot = ring(FOOT, 160);
    run(foot, .07, 9); run(foot, .4, 1.3);
    c.globalCompositeOperation = "source-over";
  },
};

/* ── 11. HELPERS · Agent Swarm ───────────────────────────────────────────── */
// Small copies of the orb split off while helpers (runs or subagents) work, and fly home when they finish.
export const agentSwarm = {
  id: "agentSwarm", modes: ["Auto"], linger: 1.5,
  stillRunning(x) { return x.helpers > 0; },
  init(s) { s.k = 0; s.n = 1; s.flash = 0; },
  ctl(orb, s) { orb.setStyle({ radiusScale: 1 - .22 * s.k, rate: .12 }); },
  front(c, w, h, t, dt, s, o, x) {
    const on = x.helpers > 0; if (on) s.n = x.helpers;
    const before = s.k; s.k = clamp(s.k + (on ? dt : -dt) / 1.1, 0, 1);
    if (!on && before > 0 && s.k === 0) s.flash = 1;
    const k = ease(s.k); c.globalCompositeOperation = "lighter";
    if (k > 0) for (let i = 0; i < s.n; i++) {
      const a = (i / s.n) * TAU - Math.PI / 2 + t * .12, X = o.cx + Math.cos(a) * w * .3 * k, Y = o.cy + Math.sin(a) * h * .32 * k, a1 = clamp(k * 4, 0, 1);
      lineA(c, o.cx, o.cy, X, Y, C.cy, .2 * a1);
      for (let q = 0; q < 70; q++) { const u = (q * 2.399 + t * (.8 + (q % 5) * .1)) % TAU, v = Math.acos(1 - 2 * ((q + .5) / 70)), r = 20 + 2 * Math.sin(t * 3 + q); glow(c, X + Math.sin(v) * Math.cos(u) * r, Y + Math.cos(v) * r, 2.8, C.hi, a1 * (.35 + .5 * (Math.sin(u) + 1) / 2)); }
      if (!on) glow(c, X, Y, 15, C.wh, (1 - k) * a1);
    }
    if (s.flash > 0) { s.flash = Math.max(0, s.flash - dt * 1.8); c.strokeStyle = rgba(C.hi, s.flash); c.lineWidth = 2; c.beginPath(); c.arc(o.cx, o.cy, o.R + (1 - s.flash) * h * .3, 0, TAU); c.stroke(); }
    c.globalCompositeOperation = "source-over";
  },
};

/* ── ALWAYS · Session Satellites ─────────────────────────────────────────── */
// Every other Claude Code session orbits him: blue working, dim idle, amber waiting on you.
const phaseOf = (id) => { let n = 0; for (let i = 0; i < id.length; i++) n = (n * 31 + id.charCodeAt(i)) >>> 0; return (n % 628) / 100; };
export const sessionSatellites = {
  draw(c, w, h, t, list, o, alpha) {
    c.save(); c.globalCompositeOperation = "lighter"; c.textAlign = "center"; c.font = "500 11px system-ui";
    list.forEach((q, i) => {
      const need = q.state === "needs_you", idle = q.state === "idle", col = need ? C.am : idle ? "90,120,160" : C.hi;
      const rx = Math.min(o.R * (1.55 + i * .22), w * (.3 + i * .03)), ry = Math.min(rx * .46, h * .44), a = phaseOf(q.session_id) + t * (idle ? .12 : need ? .1 : .4 - i * .04);
      c.strokeStyle = rgba(col, (need ? .3 : .1) * alpha); c.lineWidth = 1; c.beginPath(); c.ellipse(o.cx, o.cy, rx, ry, 0, 0, TAU); c.stroke();
      const X = o.cx + Math.cos(a) * rx, Y = o.cy + Math.sin(a) * ry;
      if (!idle && !need) for (let k = 1; k < 14; k++) glow(c, o.cx + Math.cos(a - k * .045) * rx, o.cy + Math.sin(a - k * .045) * ry, 4, col, .35 * (1 - k / 14) * alpha);
      glow(c, X, Y, 13 + (need ? 6 * Math.sin(t * 6) : 0), col, (idle ? .6 : .95) * alpha); glow(c, X, Y, 4, C.wh, (idle ? .45 : .9) * alpha);
      if (!idle) { c.fillStyle = rgba(col, .95 * alpha); c.fillText(need ? `${q.voice_name || q.project}: needs you` : q.voice_name || q.project, X, Y - 13); }
    });
    c.restore();
  },
};

export const LAYERS = { codeWeave, syntaxStream, webTendrils, radarSweep, scannerBeam, neuralBloom, spectrumFilaments, neuralCascade, latticeBuild, tetheredCursor, resultBurst, agentSwarm };

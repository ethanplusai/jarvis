/**
 * JARVIS — the viewer.
 *
 * While he works, a viewer opens overhead in the command deck and the orb below
 * holds it up with threads: your screen with his pointer on it for tools that act there,
 * otherwise a window naming the action and the file or site. Frames come from
 * the server during a turn you drove; this only draws them and never stores them.
 */

import { curveWall, placeSurface } from "./wall";
import { W, H, kindOf, paintWindow, drawStack, pointOnViewer, type View, type Picture } from "./windows";

export interface Holo {
  /** `holo` / `holo_frame` messages from the server. */
  handle(msg: Record<string, unknown>): void;
  /** Advance the fade; returns how far the viewer is open, 0 to 1. */
  step(dt: number): number;
  /** Draw the viewer, lit from an orb centred at (ox, oy). */
  draw(c: CanvasRenderingContext2D, w: number, h: number, t: number, ox: number, oy: number): void;
  reset(): void;
}

const STACK = 3;           // windows kept: the one in use and the two before it
const SETTLE = .9;         // a change sooner than this retitles the window instead of opening another

const smooth = (k: number) => k * k * (3 - 2 * k);

/** One hair link from the orb to a point on the viewer, with pulses of specks travelling up it. */
function thread(c: CanvasRenderingContext2D, ox: number, oy: number, end: [number, number], bow: number, u: number, t: number, open: number, n: number, node: boolean) {
  const dx = end[0] - ox, dy = end[1] - oy, len = Math.hypot(dx, dy) || 1;
  const s: [number, number] = [ox + dx / len * 64 * u, oy + dy / len * 64 * u], m: [number, number] = [(s[0] + end[0]) / 2 + bow, (s[1] + end[1]) / 2];
  c.strokeStyle = `rgba(76,168,232,${.2 * open})`; c.lineWidth = .7 * u; c.beginPath(); c.moveTo(s[0], s[1]); c.quadraticCurveTo(m[0], m[1], end[0], end[1]); c.stroke();
  for (let k = 0; k < 4; k++) {
    const q = (t * .32 + k * .25 + n * .13) % 1, r = 1 - q, sz = 2.2 * u;
    c.fillStyle = `rgba(170,226,255,${Math.sin(q * Math.PI) * .9 * open})`;
    c.fillRect(r * r * s[0] + 2 * r * q * m[0] + q * q * end[0] - sz / 2, r * r * s[1] + 2 * r * q * m[1] + q * q * end[1] - sz / 2, sz, sz);
  }
  if (node) { const sz = 3.4 * u; c.fillStyle = `rgba(170,226,255,${.9 * open})`; c.fillRect(end[0] - sz / 2, end[1] - sz / 2, sz, sz); }
}
const canvas = () => { const c = document.createElement("canvas"); c.width = W; c.height = H; return c; };

export function createHolo(): Holo {
  let on = false, open = 0, seq = 0;
  let image: HTMLImageElement | null = null;
  let cursor: [number, number] | null = null, shown: [number, number] = [0.5, 0.5];
  const trail: [number, number][] = [];
  const clicks: { x: number; y: number; age: number }[] = [];
  let views: View[] = [];
  const stack = canvas();                       // the windows together, then slanted onto the wall

  const picture = (): Picture | null => (image ? { image, cursor, trail, clicks } : null);

  function look(verb: string, where: string, screen: boolean) {
    const kind = kindOf(verb, where, screen), front = views[views.length - 1];
    // Clicking, typing and scrolling are one window; a new site, file or kind of work is another.
    const same = front && front.screen === screen
      && (screen ? !where || !front.where || where === front.where : kind === front.kind && where === front.where);
    if (same) {
      front.verb = verb; front.where = where || front.where;
      if (!screen) front.kind = kind;
      return;
    }
    if (front && front.age < SETTLE) { Object.assign(front, { kind, verb, where, screen }); return; }
    const view: View = { kind, verb, where, screen, age: 0, canvas: views.length >= STACK ? views.shift()!.canvas : canvas() };
    views.push(view);
  }

  return {
    handle(msg) {
      if (msg.type === "holo_frame") {
        const mine = ++seq;
        // No window to show (or the pointer is not on it): fall back to the stand-in.
        if (!msg.png) { image = null; cursor = null; trail.length = 0; return; }
        const img = new Image();
        img.onload = () => { if (mine === seq && on) image = img; };
        img.src = `data:image/png;base64,${String(msg.png)}`;
        const c = msg.cursor as [number, number] | undefined;
        cursor = c ? [c[0], c[1]] : null;
        if (!c) trail.length = 0;
        return;
      }
      on = !!msg.on;
      if (!on) return;
      look(String(msg.verb ?? ""), String(msg.where ?? ""), !!msg.screen);
      const k = msg.click as [number, number] | undefined;
      if (k) clicks.push({ x: k[0], y: k[1], age: 0 });
    },

    step(dt) {
      open += ((on ? 1 : 0) - open) * (1 - Math.exp(-dt * 4));
      if (on && open > 0.99) open = 1;
      if (!on && open < 0.01) { open = 0; image = null; cursor = null; trail.length = 0; clicks.length = 0; views = []; }
      for (const view of views) view.age += dt;
      if (cursor) {
        const q = 1 - Math.exp(-dt * 14);
        shown = [shown[0] + (cursor[0] - shown[0]) * q, shown[1] + (cursor[1] - shown[1]) * q];
        trail.push([shown[0], shown[1]]);
        if (trail.length > 14) trail.shift();
      }
      for (const k of clicks) k.age += dt;
      while (clicks.length && clicks[0].age > 0.7) clicks.shift();
      return open;
    },

    draw(c, w, h, t, ox, oy) {
      const front = views[views.length - 1];
      if (open < 0.02 || !front) return;
      // Only the window in use repaints; the ones behind hold what they last showed.
      paintWindow(front, t, front.screen ? picture() : null, shown);
      drawStack(stack.getContext("2d")!, views, smooth(open));

      const k = open, dpr = c.getTransform().a, warp = curveWall(w, h);
      // Between the two wings, where the status band sits.
      const pw = Math.min(w * 0.328, h * 0.38 * 16 / 9), ph = pw * 9 / 16, x = (w - pw) / 2, y = h * 0.025;
      const at = (u: number, v: number) => warp(x + pw * u, y + ph * v);

      c.save();
      // No light: the orb holds the viewer up with hair links and the specks travelling along them.
      const u = Math.min(w / 1240, h / 697);
      c.globalCompositeOperation = "lighter";
      for (const [n, [fu, fv]] of ([[0, 1], [.5, 1], [1, 1], [.25, 1], [.75, 1]] as const).entries()) thread(c, ox, oy, at(fu, fv), (fu - .5) * 60 * u, u, t, k, n, n < 3);
      if (front.screen && image && cursor) thread(c, ox, oy, at(...pointOnViewer(image, shown)), 0, u, t, k, 7, true);
      c.globalCompositeOperation = "source-over";
      c.globalAlpha = Math.min(1, k * 2);
      placeSurface(c, stack, dpr, [x, y, pw, ph], warp);
      c.font = '500 13px ui-monospace, Consolas, monospace'; c.letterSpacing = "2px"; c.fillStyle = `rgba(170,226,255,${0.85 * k})`; c.textAlign = "center";
      c.fillText(front.where ? `${front.verb.toUpperCase()}  ·  ${front.where}` : front.verb.toUpperCase(), w / 2, warp(w / 2, y + ph)[1] + 20, pw);
      c.restore();
    },

    reset() { on = false; open = 0; image = null; cursor = null; trail.length = 0; clicks.length = 0; views = []; },
  };
}

/**
 * JARVIS — the face ("Fuller orb").
 *
 * She is the orb: createOrb's own particles, material, links, sparks, colours
 * and drift, only drawn in new places (orb.setDeform), so she starts as a ball
 * and gathers into a face. Two small orbs inside her head are the mind, which
 * takes on colour while she speaks or thinks. They draw on their own canvases
 * over the app's orb and cross-fade with it, so the task animations (which move
 * that orb's particles) are untouched: the face steps aside and comes back.
 */
import { createOrb, type Orb, type OrbStyle } from "./orb";
import DATA from "./face-data";

export type FaceState = "idle" | "listening" | "thinking" | "speaking";

export interface FaceFrame {
  state: FaceState;
  /** Whether she should be on screen; false hands the stage back to the orb. */
  show: boolean;
  /** How loud the voice being spoken or heard is, 0-1. */
  audio: number;
  /** The orb's radius and lift as it is drawn, so the two coincide. */
  orb: { radiusPx: number; liftPx: number };
}

const TAU = Math.PI * 2;
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (a: number, b: number, v: number) => { const k = clamp((v - a) / (b - a)); return k * k * (3 - 2 * k); };
let seed = 4421;
const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
const hash = (i: number) => { const v = Math.sin(i * 127.1 + 3.7) * 43758.5453; return v - Math.floor(v); };

const PARTICLES = 5000, MIND = 450;      // her face, and each half of her mind
const SC = 1.95, MID = .8;               // orb units per face unit; the face's middle
const REACH = 2.7;                       // links this short follow her features

const bytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const coords = (s: string) => Float32Array.from(new Int16Array(bytes(s).buffer), (v) => v / 800);
const HSL = (h: number) => {
  const f = (k: number) => { const m = (k + h * 12) % 12; return Math.round(255 * (.62 - .34 * Math.max(-1, Math.min(m - 3, 9 - m, 1)))); };
  return (f(0) << 16) | (f(8) << 8) | f(4);
};

/* points of the brain: two folded halves, a cerebellum and a stem, thinned to
   `MIND` on one side of the middle */
function mindPoints(side: number): number[] {
  const pts: number[] = [];
  const fold = (x: number, y: number, z: number) => Math.sin(1.5 * x + 2.1 * Math.sin(1.05 * y + .7 * z)) + Math.sin(1.4 * y + 2.0 * Math.sin(1.15 * z + .55 * x)) + Math.sin(1.45 * z + 1.9 * Math.sin(1.1 * x + .6 * y));
  for (let have = 0; have < 6500;) {
    const c = 1 - 2 * rnd(), q = Math.sqrt(1 - c * c), a = rnd() * TAU;
    let dx = Math.cos(a) * q, dy = c;
    const dz = Math.sin(a) * q;
    if (dx * side < 0) { if (rnd() < .8) continue; dx *= .12; }      // the flat inner face of each half
    if (dy < -.3) dy = -.3 + (dy + .3) * .35;                        // and the flat underside
    const x = side * 1.45 + dx * 3.7, y = 6.1 + dy * 3.5, z = -1.2 + dz * 5.9;
    const ridge = Math.abs(fold(x, y, z));
    if (ridge > .34 && rnd() > .035) continue;                       // points gather along winding folds
    pts.push(x, y, z); have++;
  }
  for (let i = 0; i < 600; i++) {                                    // cerebellum, finely ridged
    const c = 1 - 2 * rnd(), a = rnd() * TAU, ring = Math.round(c * 6) / 6, rq = Math.sqrt(Math.max(0, 1 - ring * ring));
    pts.push(side * 1.5 + Math.cos(a) * rq * 1.9, 3.5 + ring * 1.3, -5.0 + Math.sin(a) * rq * 2.0);
  }
  for (let i = 0; i < 110; i++) { const u = rnd(), a = rnd() * TAU, r = .6 - u * .3; pts.push(side * Math.abs(Math.cos(a) * r), 4.0 - u * 3.8, -2.6 - u * .8 + Math.sin(a) * r); }
  const out: number[] = [];
  while (out.length < MIND * 3) {
    const i = Math.floor(rnd() * (pts.length / 3));
    out.push(pts[i * 3], pts[i * 3 + 1], pts[i * 3 + 2]);
  }
  return out;
}

/** Where her mind sits on screen, from the middle of the orb, in CSS pixels. */
export function brainOffset(viewHeight: number): [number, number] {
  const px = SC * viewHeight / (2 * 108 * Math.tan(22.5 * Math.PI / 180));   // the face orb's camera
  return [-2.5 * px, -(6 - MID) * px];
}

export function createFace(after: HTMLCanvasElement, embedded = false) {   // embedded: fill the parent instead of the window (the sample pages)
  const F = coords(DATA.pos), S = coords(DATA.src), T = bytes(DATA.star), n = DATA.n;

  /* which star of the head each particle of the orb becomes */
  const shuffled = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]; }

  /* eyes, brows, nose, lips and the line of the jaw, found on the unshaped head */
  const featured = Uint8Array.from({ length: n }, (_, i) => {
    const x = Math.abs(S[i * 3]), y = S[i * 3 + 1], z = S[i * 3 + 2];
    if (T[i * 4 + 3] === 1) return 1;
    if (z > 2) {
      if (Math.hypot((x - 3.29) / 2.2, (y - 1.44) / 1.1) < 1) return 1;
      if (Math.abs(y - 3.1 + (x - 3) * (x - 3) * .08) < .45 && x > 1.2 && x < 5.6) return 1;
      if (x < 1 && y > -3.2 && y < 1) return 1;
      if (x < 2.7 && y > -6.5 && y < -4.5) return 1;
    }
    return y < -6.8 && y > -10 && z > 0 ? 1 : 0;
  });

  const canvases: HTMLCanvasElement[] = [];
  const make = (particles: number): Orb => {
    const c = document.createElement("canvas");
    // Blended with `screen`, its black adds nothing: only the light of the points.
    Object.assign(c.style, { position: embedded ? "absolute" : "fixed", inset: "0", width: "100%", height: "100%", pointerEvents: "none", zIndex: "1", mixBlendMode: "screen", opacity: "0" });
    after.parentElement!.insertBefore(c, after.nextSibling);
    canvases.push(c);
    const orb = createOrb(c, embedded ? { particles, embedded: true } : { particles });
    orb.setClearColor(0x000000); orb.setCameraZ(108); orb.setPaused(true);
    return orb;
  };

  let t = 0, form = 0, jaw = 0, voice = 0, level = 0, hue = .52, shut = 0, hit = 0, state: FaceState = "idle";
  let cy = 1, sy = 0, cp = 1, sp = 0;
  const tmp = [0, 0, 0];
  /* head turn and open jaw, about the neck */
  function pose(x: number, y: number, z: number, rx: number, ry: number, rz: number) {
    const jawed = smooth(-5.35, -5.65, ry) * smooth(-13, -9.5, ry) * smooth(2, 6, rz) * smooth(5, 2, Math.abs(rx));
    y -= jaw * jawed * .95;
    const k = smooth(-17, -8, ry);
    const c = 1 + (cy - 1) * k, s = sy * k, c2 = 1 + (cp - 1) * k, s2 = sp * k;
    const px = x * c + (z + 2) * s, pz = -x * s + (z + 2) * c, py = y + 11;
    tmp[0] = px; tmp[1] = py * c2 - pz * s2 - 11; tmp[2] = py * s2 + pz * c2 - 2;
  }

  const face = make(PARTICLES);
  const look: Pick<OrbStyle, "lines" | "brightness"> = { lines: .45, brightness: 1.55 };
  face.setDeform((x, y, z, i, _R, out) => {
    const j = shuffled[i % n], j3 = j * 3, rx = S[j3], ry = S[j3 + 1], rz = S[j3 + 2], h = hash(i);
    // she appears from the nose outward
    const k = smooth(0, 1, clamp(form * 1.7 - clamp(Math.hypot(rx / 7, ry / 11) * .8 + h * .2) * .7));
    if (!k) { out[0] = x; out[1] = y; out[2] = z; return 1; }

    const wob = T[j * 4 + 3] === 2 ? .9 : .1;
    let fx = F[j3] + Math.sin(t * (.5 + h) + h * 40) * wob, fy = F[j3 + 1] + Math.sin(t * (.4 + h * .8) + h * 71) * wob, fz = F[j3 + 2];
    if (state === "speaking") {                                      // her voice rings out through the particles
      const push = voice * level * Math.max(0, Math.sin(Math.hypot(rx, ry + 5.4) * 1.3 - t * 11)) * .3;
      fx += fx / 12 * push; fy += (fy + 5.4) / 12 * push; fz += push * .5;
    }
    pose(fx, fy, fz, rx, ry, rz);
    // a trace of the orb's own drift keeps her alive
    const tx = tmp[0] * SC + x * .035, ty = (tmp[1] - MID) * SC + y * .035, tz = tmp[2] * SC + z * .035;
    out[0] = x + (tx - x) * k; out[1] = y + (ty - y) * k; out[2] = z + (tz - z) * k;

    // lit from the front, as the orb's own near side is
    let g = clamp(tmp[2] / 10 + .4, .12, 1.35) * (.55 + T[j * 4 + 1] / 255 * .75);
    if (featured[j]) g *= 1.1;
    if (T[j * 4 + 3] === 1) g *= 1 - shut * .9;
    if (state === "listening") g *= 1 + Math.max(0, Math.sin(Math.hypot(rx, ry) * .95 + t * 6)) ** 8 * (.4 + level * 2);   // rings travelling in
    if (state === "thinking") g *= 1 + Math.max(0, Math.sin(ry * .55 - t * 4 + Math.abs(rx) * .25)) ** 12 * 1.8;           // thought climbing
    return 1 + (g - 1) * k;
  }, look);

  const minds = [-1, 1].map((side) => {
    const P = mindPoints(side), orb = make(MIND);
    const mindLook: Pick<OrbStyle, "lines" | "brightness"> = { lines: 0, brightness: .75 };
    orb.setDeform((x, y, z, i, _R, out) => {
      const px = P[i * 3], py = P[i * 3 + 1], pz = P[i * 3 + 2], dist = Math.hypot(px, py - 4.5, pz + 1);
      /* idle: slow thought passing through. speaking or thinking: bursts of it */
      const idle = Math.max(0, Math.sin(dist * 1.1 - t * 1.1)) ** 14;
      const talk = Math.max(0, Math.sin(dist * 1.5 - t * 7 + hash(i) * 3)) ** 6 * voice * (.5 + level);
      pose(px * (1 + talk * .04), py, pz, 0, 4, 0);
      out[0] = tmp[0] * SC + x * .02; out[1] = (tmp[1] - MID) * SC + y * .02; out[2] = tmp[2] * SC + z * .02;
      return smooth(.6, 1, form) * (.13 + idle * .4 + voice * .16 + talk * .45 + hit * .9);
    }, mindLook);
    return { orb, look: mindLook, side };
  });
  const orbs = [face, ...minds.map((m) => m.orb)];

  let opacity = 0, lift = NaN, was = "", nextBlink = 3, blinkAt = -9;

  return {
    /** The uplink has arrived: her mind catches the light. */
    ping() { hit = 1; },
    /** How much of the stage she has, 0-1; the orb takes the rest. */
    step(dt: number, frame: FaceFrame): number {
      const before = opacity;
      opacity = clamp(opacity + (frame.show ? dt / .7 : -dt / .8));
      if (!!before !== !!opacity) for (const orb of orbs) orb.setPaused(!opacity);
      for (const c of canvases) c.style.opacity = String(opacity);
      if (!opacity) { form = 0; return 0; }

      const nextLift = frame.orb.liftPx / window.innerHeight;
      if (nextLift !== lift) { lift = nextLift; for (const orb of orbs) orb.setLift(lift); }

      state = frame.state;
      if (state !== was) { for (const orb of orbs) orb.setState(state); was = state; }
      t += dt;
      hit *= Math.pow(.05, dt);
      form = clamp(form + (frame.show ? dt / 2.2 : -dt / .9));
      const thinking = state === "thinking", minded = thinking || state === "speaking";
      voice += ((minded ? 1 : 0) - voice) * Math.min(1, dt * (minded ? 5 : 1.6));
      const pulse = thinking ? Math.abs(Math.sin(t * 8.3) * Math.sin(t * 2.9 + .5)) ** .7 : frame.audio;
      level += (pulse - level) * Math.min(1, dt * 14);
      jaw += ((state === "speaking" ? frame.audio : 0) - jaw) * Math.min(1, dt * 18);
      if (t > nextBlink) { blinkAt = t; nextBlink = t + 3 + rnd() * 4; }
      shut = t - blinkAt < .3 ? Math.sin((t - blinkAt) / .3 * Math.PI) : 0;
      const yaw = Math.sin(t * .19) * .22 + Math.sin(t * .09) * .08, pitch = .03 + Math.sin(t * .15 + 1) * .03 + (state === "listening" ? .08 : 0);
      cy = Math.cos(yaw); sy = Math.sin(yaw); cp = Math.cos(pitch); sp = Math.sin(pitch);

      face.setStyle({ reach: 8 + (REACH - 8) * form, electrons: thinking ? .015 : 0 });
      hue += dt * voice * (.12 + level * .35);
      for (const m of minds) {
        m.look.lines = .3 * smooth(.6, 1, form);
        m.orb.setStyle({ color: hit > .25 ? 0x5dffb0 : voice > .15 ? HSL((hue + (m.side > 0 ? .2 : 0)) % 1) : 0x4ca8e8, colorRate: .15, reach: 2.2 });
      }
      return opacity;
    },
  };
}

export type Face = ReturnType<typeof createFace>;

/**
 * The speaking form: while JARVIS talks, the orb's own particles settle into a
 * disc seen at an angle and rings travel outward across it. The disc is held for
 * as long as he is speaking; the voice only changes how high the rings stand.
 */

import type { Orb } from "./orb";

const BANDS = 64;
const RADIUS = 21;   // fixed, so the disc does not breathe with the orb's state
const TILT = .98;

const clamp = (v: number) => Math.min(1, Math.max(0, v));
const hash = (i: number) => { const v = Math.sin(i * 127.1) * 43758.5453; return v - Math.floor(v); };

export function createRipple(orb: Orb) {
  const bands = new Float32Array(BANDS);
  let formed = 0, travel = 0, level = 0, time = 0, on = false;

  function shape(x: number, y: number, z: number, i: number, _radius: number, out: Float32Array): number {
    const rr = Math.sqrt(hash(i + 1)), a = hash(i) * Math.PI * 2 + time * .05;
    const v = bands[Math.floor(clamp(rr * .5) * (BANDS - 1))];
    const ph = rr * 19 - travel, h = Math.sin(ph) * (1 - rr * .6) * (.22 + level * .5 + v * .3) * RADIUS * .42;
    // particles bunch on the crests, which is what draws the rings
    const r = rr * RADIUS * 1.75 + Math.cos(ph) * RADIUS * .06;
    const pz = Math.sin(a) * r;
    out[0] = x + (Math.cos(a) * r - x) * formed;
    out[1] = y + (h * Math.cos(TILT) - pz * Math.sin(TILT) * .5 - y) * formed;
    out[2] = z + (pz * Math.cos(TILT) + h * Math.sin(TILT) - z) * formed;
    const glow = .2 + Math.max(0, Math.sin(ph)) ** 8 * (3.2 + level * 2.5) * (1.15 - rr * .55);
    return 1 + (glow - 1) * formed;
  }

  return {
    /** Call every frame. `freq` is the voice's byte frequency data, or null. */
    step(speaking: boolean, freq: Uint8Array | null, dt: number) {
      formed += ((speaking ? 1 : 0) - formed) * Math.min(1, dt * 2.2);
      if (!speaking && formed < .01) {
        if (on) { on = false; formed = 0; orb.setDeform(null); }
        return;
      }
      time += dt;
      travel += dt * 4.2;
      let sum = 0;
      for (let i = 0; i < BANDS; i++) {
        const raw = speaking && freq ? freq[Math.min(freq.length - 1, 2 + Math.floor(i * 1.6))] / 255 : 0;
        const target = raw * raw * 1.3;
        bands[i] += (target - bands[i]) * Math.min(1, dt * 5);
        sum += target;
      }
      level += (clamp(sum / BANDS * 2.4) - level) * Math.min(1, dt * 3);
      if (!on) { on = true; orb.setDeform(shape, { lines: .14, brightness: 1.4 }); }
    },
  };
}

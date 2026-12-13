/**
 * The hearing floor: a fine web of nodes laid flat beneath the orb. It lies
 * faint and still, and only while JARVIS is hearing a voice does it lift into
 * swells that roll in toward him.
 */

const BANDS = 64, COLS = 46, ROWS = 20;
const HORIZON = .66;   // fraction of the window height where the floor ends
const LINE = "92,190,255", NODE = "170,235,255";

type Node = { x: number; y: number; lift: number; lit: number };

const clamp = (v: number) => Math.min(1, Math.max(0, v));
const hash = (i: number) => { const v = Math.sin(i * 127.1) * 43758.5453; return v - Math.floor(v); };
const fade = (d: number) => (1 - d) ** 1.5 * .97 + .03;

/** `boxed` sizes the floor from its parent instead of the window (sample pages). */
export function createFloor(after: HTMLElement, boxed = false) {
  const canvas = document.createElement("canvas");
  // `screen` adds the lines' light to the orb and background without covering them.
  canvas.style.cssText = `position:${boxed ? "absolute" : "fixed"};inset:0;width:100%;height:100%;pointer-events:none;mix-blend-mode:screen;z-index:1`;
  after.parentElement!.insertBefore(canvas, after.nextSibling);
  const c = canvas.getContext("2d")!;
  const bands = new Float32Array(BANDS);
  let w = 0, h = 0, awake = 0, level = 0, time = 0, stale = true;

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const box = boxed ? canvas.parentElement!.getBoundingClientRect() : null;
    w = box ? box.width : window.innerWidth; h = box ? box.height : window.innerHeight;
    if (!w || !h) return;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    stale = true;
  }
  const watch = boxed ? new ResizeObserver(resize) : null;
  if (watch) watch.observe(canvas.parentElement!);
  else window.addEventListener("resize", resize);
  resize();

  function line(a: Node, b: Node, alpha: number, width: number) {
    c.strokeStyle = `rgba(${LINE},${clamp(alpha)})`;
    c.lineWidth = width;
    c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
  }

  function draw() {
    const horizon = h * HORIZON, near = h - horizon + 6, far = 6.5;
    const grid: Node[][] = [];
    for (let r = 0; r <= ROWS; r++) {
      const d = r / ROWS, row: Node[] = [];
      for (let i = 0; i <= COLS; i++) {
        const u = i / COLS * 2 - 1;
        const dist = Math.hypot(u * 1.5, (d - .3) * 1.8), ph = dist * 11 + time * 5.5;
        const voice = bands[Math.floor(clamp(dist * .45) * (BANDS - 1))];
        const lift = awake * Math.max(0, Math.sin(ph)) ** 2 * (.12 + voice + level * .4) * Math.exp(-dist * .55) * .34;
        const depth = clamp(d + (r ? (hash(r * 57 + i) - .5) / ROWS * .7 : 0));
        const zz = 1 + depth * (far - 1);
        row.push({
          x: w / 2 + (u + (hash(i * 31 + r) - .5) / COLS) * w * .52,
          y: horizon + near * (1 - lift) / zz,
          lift, lit: Math.max(0, Math.sin(ph)) ** 4,
        });
      }
      grid.push(row);
    }
    c.clearRect(0, 0, w, h);
    c.globalCompositeOperation = "lighter";
    for (let r = ROWS; r >= 0; r--) {
      const d = r / ROWS, base = (.06 + awake * .13) * fade(d);
      for (let i = 0; i <= COLS; i++) {
        const p = grid[r][i];
        if (i < COLS) line(p, grid[r][i + 1], base, .8);
        if (r < ROWS) line(p, grid[r + 1][i], base + p.lift * 1.6, .8);
        if (r < ROWS && i < COLS && hash(i + r * 99) > .6) line(p, grid[r + 1][i + 1], base * .7 + p.lift, .6);
        const size = .7 + p.lift * 6 * (1 - d * .5);
        c.fillStyle = `rgba(${NODE},${clamp((.2 + awake * (p.lit * .5 + p.lift * 3)) * fade(d))})`;
        c.fillRect(p.x - size, p.y - size, size * 2, size * 2);
      }
    }
    c.globalCompositeOperation = "source-over";
  }

  return {
    destroy() { watch?.disconnect(); window.removeEventListener("resize", resize); canvas.remove(); },
    /** Call every frame. `freq` is the microphone's byte frequency data, or null. */
    step(hearing: boolean, freq: Uint8Array | null, dt: number) {
      awake += ((hearing ? 1 : 0) - awake) * Math.min(1, dt * 2.2);
      if (!hearing && awake < .01) awake = 0;
      // Dormant, nothing moves: draw it once and leave it.
      if ((!awake && !stale) || !w) return;
      time += dt;
      let sum = 0;
      for (let i = 0; i < BANDS; i++) {
        const raw = hearing && freq ? freq[Math.min(freq.length - 1, 2 + Math.floor(i * 1.6))] / 255 : 0;
        const target = raw * raw * 1.3;
        bands[i] += (target - bands[i]) * Math.min(1, dt * 13);
        sum += target;
      }
      level += (clamp(sum / BANDS * 2.4) - level) * Math.min(1, dt * 5);
      stale = false;
      draw();
    },
  };
}

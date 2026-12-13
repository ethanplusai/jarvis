/**
 * JARVIS — Multi-mode particle visualization.
 *
 * Floating particles with line connections between nearby ones.
 * Lines fade in/out based on state. Transition tumble on state change.
 * Speaking pulls particles closer for denser connections.
 */

import * as THREE from "three";

// "compacting": the brain is being swapped for a fresh one behind the scenes
// (a context rotation). He answers nothing for a few seconds, and silence with
// no explanation reads as a crash. It used to be followed by a spoken line;
// the user found that annoying, so the orb carries it instead: dim, slow,
// drawn inward, in a cooler colour -- unmistakably not "about to answer".
export type OrbState = "idle" | "listening" | "thinking" | "speaking" | "compacting";

/**
 * Everything here is optional and multiplies/overrides what the state already
 * chose, so an orb nobody calls `setStyle` on behaves exactly as before. It is
 * how a task animation (browsing, building, an error...) tints and pulses the
 * same orb instead of drawing a different one.
 */
export interface OrbStyle {
  color?: number;        // 0xRRGGBB: tint for particles and lines
  colorRate?: number;    // how fast the tint is reached (default 0.015)
  radiusScale?: number;  // multiplies the state's radius
  brightness?: number;   // multiplies the state's brightness
  speed?: number;        // multiplies the state's drift speed
  lines?: number;        // overrides the state's connection-line amount (0-1)
  reach?: number;        // how far apart two points may be and still be linked (default 8)
  electrons?: number;    // overrides the electron spawn rate
  rate?: number;         // easing toward targets (default 0.02; higher = snappier)
  shake?: number;        // camera jitter, in world units
}

export interface OrbOptions {
  /** Size from the canvas's own box (not the window) and track its resizes. */
  embedded?: boolean;
  /** Transparent background, so 2D layers can sit behind the orb. */
  transparent?: boolean;
  cameraZ?: number;      // default 80; larger leaves room around the orb
  particles?: number;    // default 2000
}

/**
 * Reshapes what is DRAWN, never the simulation: given a particle where it would
 * appear (view-aligned, orb centre at 0), write where to put it into `out` and
 * return how brightly to draw it (1 = as usual).
 */
export type OrbDeform = (x: number, y: number, z: number, i: number, radius: number, out: Float32Array) => number;

export interface Orb {
  /** `look` holds while the shape does, on top of whatever setStyle chose. */
  setDeform(fn: OrbDeform | null, look?: Pick<OrbStyle, "lines" | "brightness">): void;
  setState(s: OrbState): void;
  setAnalyser(a: AnalyserNode | null): void;
  /** Drive the audio response by hand (0-1) when there is no analyser. */
  setLevels(bass: number, mid: number): void;
  setStyle(style: OrbStyle | null): void;
  /** Pull the camera back (or in) so the orb leaves room around it for task animations. */
  /** Raise the orb by a fraction of the view height, to leave a floor beneath it. */
  setLift(fraction: number): void;
  /** Slide the orb left by a fraction of the view width. */
  setShift(fraction: number): void;
  setCameraZ(z: number): void;
  /** The colour the orb's canvas is cleared to (ignored when transparent). */
  setClearColor(hex: number): void;
  setPaused(paused: boolean): void;
  /** Where the orb is on its canvas, in CSS pixels. */
  getMetrics(): { widthPx: number; heightPx: number; liftPx: number; radiusPx: number };
  destroy(): void;
}

export function createOrb(canvas: HTMLCanvasElement, opts: OrbOptions = {}): Orb {
  let destroyed = false;
  let slide = 0, lift = 0;
  const N = opts.particles ?? 2000;
  const embedded = !!opts.embedded;
  const sizeNow = () => embedded
    ? { w: Math.max(1, canvas.clientWidth), h: Math.max(1, canvas.clientHeight) }
    : { w: window.innerWidth, h: window.innerHeight };

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: !!opts.transparent });
  renderer.setPixelRatio(embedded ? Math.min(window.devicePixelRatio, 2) : window.devicePixelRatio);
  const first = sizeNow();
  renderer.setSize(first.w, first.h, !embedded);
  if (opts.transparent) renderer.setClearColor(0x000000, 0);
  else renderer.setClearColor(0x050508, 1);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, first.w / first.h, 1, 1000);
  camera.position.z = opts.cameraZ ?? 80;
  let cameraZ = camera.position.z;

  // ── Particles ──
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(N * 3);
  const vel = new Float32Array(N * 3);
  const phase = new Float32Array(N);

  for (let i = 0; i < N; i++) {
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);
    const r = Math.pow(Math.random(), 0.5) * 25;
    pos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    pos[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta);
    pos[i * 3 + 2] = r * Math.cos(phi);
    phase[i] = Math.random() * 1000;
  }

  // `shown` is what is drawn: a copy of the simulation, optionally reshaped.
  const shown = pos.slice();
  const tone = new Float32Array(N * 3).fill(1);
  const moved = new Float32Array(3);
  const turn = new THREE.Matrix4();
  let deform: OrbDeform | null = null;
  let look: Pick<OrbStyle, "lines" | "brightness"> = {};

  geo.setAttribute("position", new THREE.BufferAttribute(shown, 3));
  geo.setAttribute("color", new THREE.BufferAttribute(tone, 3));

  const mat = new THREE.PointsMaterial({
    color: 0x4ca8e8, size: 0.4, transparent: true, opacity: 0.6,
    sizeAttenuation: true, blending: THREE.AdditiveBlending, depthWrite: false,
  });

  const points = new THREE.Points(geo, mat);
  scene.add(points);

  // ── Connection lines ──
  const MAX_LINES = 8000;
  const linePos = new Float32Array(MAX_LINES * 6);
  const lineGeo = new THREE.BufferGeometry();
  lineGeo.setAttribute("position", new THREE.BufferAttribute(linePos, 3));
  lineGeo.setDrawRange(0, 0);

  const lineMat = new THREE.LineBasicMaterial({
    color: 0x4ca8e8, transparent: true, opacity: 0.0,
    blending: THREE.AdditiveBlending, depthWrite: false,
  });

  const lines = new THREE.LineSegments(lineGeo, lineMat);
  scene.add(lines);

  // ── Electrons — bright dots that travel along connections ──
  const MAX_ELECTRONS = 200;
  const electronGeo = new THREE.BufferGeometry();
  const electronPos = new Float32Array(MAX_ELECTRONS * 3);
  electronGeo.setAttribute("position", new THREE.BufferAttribute(electronPos, 3));
  electronGeo.setDrawRange(0, 0);

  const electronMat = new THREE.PointsMaterial({
    color: 0xffffff, size: 0.8, transparent: true, opacity: 1.0,
    sizeAttenuation: true, blending: THREE.AdditiveBlending, depthWrite: false,
  });

  const electrons = new THREE.Points(electronGeo, electronMat);
  scene.add(electrons);

  // Each electron: start point, end point, progress (0-1), speed
  interface Electron { sx: number; sy: number; sz: number; ex: number; ey: number; ez: number; t: number; speed: number; }
  const activeElectrons: Electron[] = [];
  let electronSpawnRate = 0;
  let targetElectronRate = 0;
  let lastElectronSpawn = 0; // timestamp of last spawn

  // Store active connections for electron spawning
  let activeConnections: { x1: number; y1: number; z1: number; x2: number; y2: number; z2: number }[] = [];

  // ── State ──
  let state: OrbState = "idle";
  let targetRadius = 25, currentRadius = 25;
  let targetSpeed = 0.3, currentSpeed = 0.3;
  let targetBright = 0.6, currentBright = 0.6;
  let targetSize = 0.4, currentSize = 0.4;
  let lineAmount = 0, targetLineAmount = 0;
  let lineDistance = 8;

  // Transition tumble
  let spinX = 0, spinY = 0, spinZ = 0;
  let transitionEnergy = 0;
  let lastState: OrbState = "idle";

  // Depth Z
  let cloudZ = 0, cloudZVel = 0;

  // ── Audio ──
  let analyser: AnalyserNode | null = null;
  let freqData = new Uint8Array(64);
  let bass = 0, mid = 0;
  let manualBass = 0, manualMid = 0;

  // ── Task-animation overrides (see OrbStyle); empty = unchanged behaviour ──
  let style: OrbStyle = {};
  let paused = false;
  const tint = new THREE.Color();

  const clock = new THREE.Clock();

  function animate() {
    if (destroyed) return;
    requestAnimationFrame(animate);
    if (paused) return;
    const t = clock.getElapsedTime();

    switch (state) {
      case "idle":
        targetRadius = 28; targetSpeed = 0.2; targetBright = 0.5; targetSize = 0.35;
        targetLineAmount = 0.15; targetElectronRate = 0; break;
      case "listening":
        targetRadius = 22; targetSpeed = 0.3; targetBright = 0.65; targetSize = 0.4;
        targetLineAmount = 0.4; targetElectronRate = 0; break;
      case "thinking":
        targetRadius = 16; targetSpeed = 0.5; targetBright = 0.7; targetSize = 0.3;
        targetLineAmount = 1.0; targetElectronRate = 0.015; break;
      case "speaking":
        targetRadius = 18; targetSpeed = 0.2; targetBright = 0.7; targetSize = 0.4;
        targetLineAmount = 0.8; targetElectronRate = 0; break;
      case "compacting":
        // Smaller than idle, slower than anything, half the brightness, no
        // connecting lines: a held breath, not a working mind.
        targetRadius = 12; targetSpeed = 0.08; targetBright = 0.28; targetSize = 0.28;
        targetLineAmount = 0.0; targetElectronRate = 0; break;
    }

    // A task animation may bend what the state chose (all optional).
    if (style.radiusScale !== undefined) targetRadius *= style.radiusScale;
    const brighten = look.brightness ?? style.brightness, webbing = look.lines ?? style.lines;
    if (brighten !== undefined) targetBright *= brighten;
    if (style.speed !== undefined) targetSpeed *= style.speed;
    if (webbing !== undefined) targetLineAmount = webbing;
    if (style.electrons !== undefined) targetElectronRate = style.electrons;
    const ease = style.rate ?? 0.02;

    currentRadius += (targetRadius - currentRadius) * ease;
    currentSpeed += (targetSpeed - currentSpeed) * ease;
    currentBright += (targetBright - currentBright) * ease;
    currentSize += (targetSize - currentSize) * ease;
    lineAmount += (targetLineAmount - lineAmount) * ease;
    electronSpawnRate += (targetElectronRate - electronSpawnRate) * ease;

    // Transition energy
    if (state !== lastState) { transitionEnergy = 1.0; lastState = state; }
    transitionEnergy *= 0.985;
    if (transitionEnergy > 0.05) {
      spinX += transitionEnergy * 0.012 * Math.sin(t * 1.7);
      spinY += transitionEnergy * 0.015;
      spinZ += transitionEnergy * 0.008 * Math.cos(t * 1.3);
    }

    // Audio
    bass = 0; mid = 0;
    if (analyser) {
      analyser.getByteFrequencyData(freqData);
      let bSum = 0, mSum = 0;
      for (let i = 0; i < 8; i++) bSum += freqData[i];
      for (let i = 8; i < 24; i++) mSum += freqData[i];
      bass = bSum / (8 * 255); mid = mSum / (16 * 255);
    } else {
      bass = manualBass; mid = manualMid;
    }

    // Depth Z breathing
    let zTarget = Math.sin(t * 0.12) * 8;
    if (state === "thinking") zTarget = Math.sin(t * 0.3) * 15 + Math.sin(t * 0.9) * 6;
    else if (state === "speaking") zTarget = Math.sin(t * 0.15) * 6 - bass * 10;
    else if (state === "compacting") zTarget = -20 + Math.sin(t * 0.08) * 3;   // withdrawn, barely moving
    cloudZVel += (zTarget - cloudZ) * 0.008;
    cloudZVel *= 0.94;
    cloudZ += cloudZVel;

    points.rotation.x = spinX; points.rotation.y = spinY; points.rotation.z = spinZ;
    points.position.z = cloudZ;
    lines.rotation.x = spinX; lines.rotation.y = spinY; lines.rotation.z = spinZ;
    lines.position.z = cloudZ;

    // ── Update particles ──
    const p = geo.getAttribute("position") as THREE.BufferAttribute;
    const a = pos;

    for (let i = 0; i < N; i++) {
      const i3 = i * 3;
      let x = a[i3], y = a[i3 + 1], z = a[i3 + 2];
      const px = phase[i];

      vel[i3] += Math.sin(t * 0.05 + px) * 0.001 * currentSpeed;
      vel[i3 + 1] += Math.cos(t * 0.06 + px * 1.3) * 0.001 * currentSpeed;
      vel[i3 + 2] += Math.sin(t * 0.055 + px * 0.7) * 0.001 * currentSpeed;
      vel[i3] += Math.sin(t * 0.02 + px * 2.1 + y * 0.1) * 0.0008 * currentSpeed;
      vel[i3 + 1] += Math.cos(t * 0.025 + px * 1.7 + z * 0.1) * 0.0008 * currentSpeed;
      vel[i3 + 2] += Math.sin(t * 0.022 + px * 0.9 + x * 0.1) * 0.0008 * currentSpeed;

      const dist = Math.sqrt(x * x + y * y + z * z) || 0.01;
      const pull = Math.max(0, dist - currentRadius) * 0.002 + 0.0003;
      vel[i3] -= (x / dist) * pull;
      vel[i3 + 1] -= (y / dist) * pull;
      vel[i3 + 2] -= (z / dist) * pull;

      if (bass > 0.05) {
        vel[i3] += (x / dist) * bass * 0.02;
        vel[i3 + 1] += (y / dist) * bass * 0.02;
        vel[i3 + 2] += (z / dist) * bass * 0.02;
      }
      if (state === "speaking" && mid > 0.1) {
        const pulse = Math.sin(t * 8 + px);
        vel[i3] += (x / dist) * mid * 0.012 * pulse;
        vel[i3 + 1] += (y / dist) * mid * 0.012 * pulse;
      }

      vel[i3] *= 0.992; vel[i3 + 1] *= 0.992; vel[i3 + 2] *= 0.992;
      a[i3] += vel[i3]; a[i3 + 1] += vel[i3 + 1]; a[i3 + 2] += vel[i3 + 2];
    }
    p.needsUpdate = true;

    if (deform) {
      // Spin is applied here instead, so a shape stays facing the viewer.
      const m = turn.makeRotationFromEuler(points.rotation.set(spinX, spinY, spinZ)).elements;
      for (let i = 0; i < N; i++) {
        const i3 = i * 3, x = a[i3], y = a[i3 + 1], z = a[i3 + 2];
        const vx = m[0] * x + m[4] * y + m[8] * z, vy = m[1] * x + m[5] * y + m[9] * z, vz = m[2] * x + m[6] * y + m[10] * z;
        moved[0] = vx; moved[1] = vy; moved[2] = vz;
        const glow = deform(vx, vy, vz, i, currentRadius, moved);
        shown[i3] = moved[0]; shown[i3 + 1] = moved[1]; shown[i3 + 2] = moved[2];
        tone[i3] = tone[i3 + 1] = tone[i3 + 2] = glow;
      }
      points.rotation.set(0, 0, 0); lines.rotation.set(0, 0, 0);
      (geo.getAttribute("color") as THREE.BufferAttribute).needsUpdate = true;
    } else shown.set(a);

    // ── Update lines ──
    if (lineAmount > 0.01) {
      const lp = lineGeo.getAttribute("position") as THREE.BufferAttribute;
      const la = lp.array as Float32Array;
      let lineCount = 0;
      const maxDist = (style.reach ?? lineDistance) * (1 + bass * 0.5);
      const maxDistSq = maxDist * maxDist;
      const step = Math.max(1, Math.floor(N / 600));

      for (let i = 0; i < N && lineCount < MAX_LINES; i += step) {
        const i3 = i * 3;
        const x1 = shown[i3], y1 = shown[i3 + 1], z1 = shown[i3 + 2];
        for (let j = i + step; j < N && lineCount < MAX_LINES; j += step) {
          const j3 = j * 3;
          const dx = shown[j3] - x1, dy = shown[j3 + 1] - y1, dz = shown[j3 + 2] - z1;
          if (dx * dx + dy * dy + dz * dz < maxDistSq) {
            const idx = lineCount * 6;
            la[idx] = x1; la[idx+1] = y1; la[idx+2] = z1;
            la[idx+3] = shown[j3]; la[idx+4] = shown[j3+1]; la[idx+5] = shown[j3+2];
            lineCount++;
          }
        }
      }
      lineGeo.setDrawRange(0, lineCount * 2);
      lp.needsUpdate = true;
      lineMat.opacity = lineAmount * 0.12;

      // Store connections for electron spawning
      activeConnections = [];
      for (let c = 0; c < Math.min(lineCount, 500); c++) {
        const ci = c * 6;
        activeConnections.push({
          x1: la[ci], y1: la[ci+1], z1: la[ci+2],
          x2: la[ci+3], y2: la[ci+4], z2: la[ci+5],
        });
      }
    } else {
      lineGeo.setDrawRange(0, 0);
      activeConnections = [];
    }

    // ── Update electrons — only during thinking ──
    // One fires off every ~1 second, max 3 alive, takes 2-4s to travel
    if (activeConnections.length > 0 && electronSpawnRate > 0.005) {
      if (activeElectrons.length < 3 && (t - lastElectronSpawn) > 1.0) {
        const conn = activeConnections[Math.floor(Math.random() * activeConnections.length)];
        // speed: 1/fps * speed = progress per frame. At 60fps, speed 0.005 = 200 frames = 3.3s
        activeElectrons.push({
          sx: conn.x1, sy: conn.y1, sz: conn.z1,
          ex: conn.x2, ey: conn.y2, ez: conn.z2,
          t: 0,
          speed: 0.003 + Math.random() * 0.003, // 2-4 seconds to travel
        });
        lastElectronSpawn = t;
      }
    }

    // Update electron positions
    const ep = electronGeo.getAttribute("position") as THREE.BufferAttribute;
    const ea = ep.array as Float32Array;
    let aliveCount = 0;

    for (let e = activeElectrons.length - 1; e >= 0; e--) {
      const el = activeElectrons[e];
      el.t += el.speed;
      if (el.t >= 1) {
        activeElectrons.splice(e, 1);
        continue;
      }
      const ei = aliveCount * 3;
      ea[ei] = el.sx + (el.ex - el.sx) * el.t;
      ea[ei + 1] = el.sy + (el.ey - el.sy) * el.t;
      ea[ei + 2] = el.sz + (el.ez - el.sz) * el.t;
      aliveCount++;
    }

    electronGeo.setDrawRange(0, aliveCount);
    ep.needsUpdate = true;

    // Electrons follow the same rotation/position as the main group
    if (deform) electrons.rotation.set(0, 0, 0);
    else { electrons.rotation.x = spinX; electrons.rotation.y = spinY; electrons.rotation.z = spinZ; }
    electrons.position.z = cloudZ;

    mat.opacity = currentBright + bass * 0.08;
    mat.size = currentSize + bass * 0.05;

    if (style.color !== undefined) { const r = style.colorRate ?? 0.015; tint.setHex(style.color); mat.color.lerp(tint, r); lineMat.color.lerp(tint, r); }
    else if (state === "thinking") { mat.color.lerp(new THREE.Color(0x6ec4ff), 0.015); lineMat.color.lerp(new THREE.Color(0x6ec4ff), 0.015); }
    else if (state === "speaking") { mat.color.lerp(new THREE.Color(0x5ab8f0), 0.015); lineMat.color.lerp(new THREE.Color(0x5ab8f0), 0.015); }
    else if (state === "compacting") { mat.color.lerp(new THREE.Color(0x3a5f8a), 0.03); lineMat.color.lerp(new THREE.Color(0x3a5f8a), 0.03); }   // desaturated, cooler
    else { mat.color.lerp(new THREE.Color(0x4ca8e8), 0.015); lineMat.color.lerp(new THREE.Color(0x4ca8e8), 0.015); }

    const jitter = style.shake ?? 0;
    camera.position.x = Math.sin(t * 0.02) * 5 + (jitter ? (Math.random() - 0.5) * jitter : 0);
    camera.position.y = Math.cos(t * 0.03) * 3 + (jitter ? (Math.random() - 0.5) * jitter : 0);
    camera.lookAt(0, 0, cloudZ * 0.2);

    renderer.render(scene, camera);
  }

  function applyView() {
    const s = sizeNow();
    if (slide || lift) camera.setViewOffset(s.w, s.h, s.w * slide, s.h * lift, s.w, s.h);
    else if (camera.view?.enabled) camera.clearViewOffset();
  }

  function onResize() {
    const s = sizeNow();
    camera.aspect = s.w / s.h;
    camera.updateProjectionMatrix();
    renderer.setSize(s.w, s.h, !embedded);
    applyView();
  }

  window.addEventListener("resize", onResize);
  // An embedded orb follows its own box, which changes without a window resize.
  const box = embedded && typeof ResizeObserver !== "undefined" ? new ResizeObserver(onResize) : null;
  box?.observe(canvas);
  animate();

  return {
    setState(s: OrbState) { state = s; },
    setAnalyser(a: AnalyserNode | null) {
      analyser = a;
      if (a) freqData = new Uint8Array(a.frequencyBinCount);
    },
    setDeform(fn: OrbDeform | null, over?: Pick<OrbStyle, "lines" | "brightness">) {
      deform = fn;
      look = (fn && over) || {};
      mat.vertexColors = !!fn; mat.needsUpdate = true;
    },
    setLevels(b: number, m: number) { manualBass = b; manualMid = m; },
    setStyle(s: OrbStyle | null) { style = s ?? {}; },
    setCameraZ(z: number) { cameraZ = z; camera.position.z = z; },
    // Slide the orb left by a fraction of the view width, without moving the canvas.
    setShift(fraction: number) { slide = fraction; applyView(); },
    setLift(fraction: number) { lift = fraction; applyView(); },
    setClearColor(hex: number) { if (!opts.transparent) renderer.setClearColor(hex, 1); },
    setPaused(p: boolean) { paused = p; },
    getMetrics() {
      const s = sizeNow();
      // The camera sees (2 * z * tan(fov / 2)) world units top to bottom.
      const unitsTall = 2 * cameraZ * Math.tan((45 / 2) * Math.PI / 180);
      return { widthPx: s.w, heightPx: s.h, liftPx: s.h * lift, radiusPx: currentRadius * (s.h / unitsTall) };
    },
    destroy() {
      destroyed = true;
      window.removeEventListener("resize", onResize);
      box?.disconnect();
      renderer.dispose();
      // Release the GPU context now, not whenever the browser gets round to it:
      // a page with many orbs would otherwise hit the per-page WebGL cap.
      renderer.forceContextLoss();
    },
  };
}

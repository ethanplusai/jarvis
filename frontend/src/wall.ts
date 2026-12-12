/** The slight curve of the wall the overhead viewer's windows hang on. */
type G = CanvasRenderingContext2D;
export type Rect = [x: number, y: number, w: number, h: number];
export type Warp = (x: number, y: number) => [number, number];
const CURVE = .2;

export function curveWall(w: number, h: number): Warp {
  return (x, y) => { const u = (x - w / 2) / (w / 2); return [x, h * .4 + (y - h * .4) * (1 + CURVE * u * u)]; };
}

/** Draws a flat canvas onto the stage through `warp`, in narrow upright strips. */
export function placeSurface(c: G, cv: HTMLCanvasElement, dpr: number, [x, y, pw, ph]: Rect, warp: Warp) {
  const n = Math.max(1, Math.ceil(pw / 4));
  c.save();
  for (let i = 0; i < n; i++) {
    const x0 = x + i * pw / n, x1 = x + (i + 1) * pw / n, a = warp(x0, y), b = warp(x1, y), d = warp(x0, y + ph);
    const sx = i * cv.width / n, sw = cv.width / n, sh = cv.height, over = i < n - 1 ? 1.2 : 0;
    c.setTransform(dpr * (b[0] - a[0]) / sw, dpr * (b[1] - a[1]) / sw, dpr * (d[0] - a[0]) / sh, dpr * (d[1] - a[1]) / sh, dpr * a[0], dpr * a[1]);
    c.drawImage(cv, sx, 0, Math.min(sw + over, cv.width - sx), sh, 0, 0, sw + over, sh);
  }
  c.restore();
}

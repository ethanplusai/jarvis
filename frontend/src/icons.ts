/**
 * The real Windows icons for file types, as served by the JARVIS server
 * (GET /api/icon/<ext>, which asks the Windows shell). They load once, are
 * cached by the browser, and drawing falls back to a drawn document until an
 * icon has arrived (or if the platform has none).
 */

const cache = new Map<string, HTMLImageElement | null>();
const EXT_RE = /^[a-z0-9]{1,10}$/;

/** The loaded icon for this extension, or null while it loads / when there is none. */
export function iconImage(ext: string | null | undefined): HTMLImageElement | null {
  const e = (ext || "").toLowerCase();
  if (!EXT_RE.test(e)) return null;
  if (!cache.has(e)) {
    const img = new Image();
    img.onerror = () => cache.set(e, null);
    img.src = `/api/icon/${e}`;
    cache.set(e, img);
    return null;
  }
  const img = cache.get(e);
  return img && img.complete && img.naturalWidth > 0 ? img : null;
}

/** Draw a real icon centred on (x, y). Returns false when it is not available yet. */
export function drawRealIcon(c: CanvasRenderingContext2D, ext: string | null | undefined, x: number, y: number, size: number, alpha = 1): boolean {
  const img = iconImage(ext);
  if (!img) return false;
  c.save();
  c.globalAlpha = Math.max(0, Math.min(1, alpha));
  c.imageSmoothingEnabled = true;
  c.drawImage(img, x - size / 2, y - size / 2, size, size);
  c.restore();
  return true;
}

/** Ask for a few types now so they are ready before an animation needs them. */
export function preloadIcons(exts: string[]): void {
  for (const e of exts) iconImage(e);
}

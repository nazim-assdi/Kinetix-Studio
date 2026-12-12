export interface CanvasTextFontRequest {
  family: string;
  assetData?: string;
  sampleText?: string;
  fontSize?: number;
  fontWeight?: number;
  fontStyle?: 'normal' | 'italic';
}

const loadedCanvasFonts = new Map<string, Promise<void>>();

function escapeCssString(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n\f]/g, ' ');
}

/** Keep canvas preview, hit-test measurements and export on the same font shorthand. */
export function buildCanvasFontShorthand(
  family: string,
  fontWeight = 400,
  fontSize = 16,
  fontStyle: 'normal' | 'italic' = 'normal',
): string {
  const safeFamily = family.trim() || 'Plus Jakarta Sans';
  const safeWeight = Number.isFinite(fontWeight) ? Math.max(100, Math.min(900, fontWeight)) : 400;
  const safeSize = Number.isFinite(fontSize) ? Math.max(1, Math.min(1200, fontSize)) : 16;
  return `${fontStyle === 'italic' ? 'italic ' : ''}${safeWeight} ${safeSize}px "${escapeCssString(safeFamily)}", sans-serif`;
}

/**
 * Explicitly asks Chromium to resolve an installed local font (or a layer's
 * embedded font) before a canvas frame is drawn. Canvas does not repaint itself
 * when a font becomes available, so callers should redraw after this resolves.
 */
export function ensureCanvasTextFontLoaded(request: CanvasTextFontRequest): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts) return Promise.resolve();
  const family = request.family.trim() || 'Plus Jakarta Sans';
  const asset = request.assetData;
  const assetKey = asset
    ? `${asset.length}:${asset.slice(0, 36)}:${asset.slice(-36)}`
    : 'installed-local';
  const weight = Number.isFinite(request.fontWeight) ? Math.max(100, Math.min(900, request.fontWeight!)) : 400;
  const style = request.fontStyle === 'italic' ? 'italic' : 'normal';
  const key = `${family}|${assetKey}|${weight}|${style}`;
  const existing = loadedCanvasFonts.get(key);
  if (existing) return existing;

  const loading = (async () => {
    if (typeof FontFace !== 'undefined') {
      const source = asset
        ? `url("${asset}")`
        : `local("${escapeCssString(family)}")`;
      try {
        const face = new FontFace(family, source, { weight: String(weight), style });
        await face.load();
        document.fonts.add(face);
      } catch {
        // Continue to the browser's normal installed-family lookup below.
      }
    }
    try {
      await document.fonts.load(
        buildCanvasFontShorthand(family, weight, request.fontSize ?? 16, style),
        (request.sampleText ?? 'বাংলা English ১২৩ ABC').slice(0, 256),
      );
    } catch {
      // An unavailable font falls back through the authored sans-serif stack.
    }
  })();
  loadedCanvasFonts.set(key, loading);
  while (loadedCanvasFonts.size > 96) {
    const oldest = loadedCanvasFonts.keys().next().value;
    if (!oldest || oldest === key) break;
    loadedCanvasFonts.delete(oldest);
  }
  return loading;
}

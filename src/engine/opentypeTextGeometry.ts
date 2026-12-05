import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import opentype, { type Font, type FontPathCommand } from 'opentype.js';

export interface OpenTypeExtrusionOptions {
  fontSize: number;
  depth: number;
  bevelSize?: number;
  bevelSegments?: number;
  lineHeight?: number;
  extrusionAngle?: number;
}

const parsedFonts = new Map<string, Font>();

function fontBytesFromDataUrl(dataUrl: string): ArrayBuffer {
  const payload = dataUrl.includes(',') ? dataUrl.slice(dataUrl.indexOf(',') + 1) : dataUrl;
  const binary = atob(payload);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes.buffer;
}

/** Fast, stable cache key; avoids hashing a multi-megabyte font on every video frame. */
export function getOpenTypeFontFingerprint(dataUrl?: string): string {
  if (!dataUrl) return 'bundled';
  const middle = Math.floor(dataUrl.length / 2);
  return [
    dataUrl.length,
    dataUrl.slice(0, 48),
    dataUrl.slice(Math.max(0, middle - 24), middle + 24),
    dataUrl.slice(-48),
  ].join(':');
}

function getParsedFont(dataUrl: string): Font {
  const key = getOpenTypeFontFingerprint(dataUrl);
  const existing = parsedFonts.get(key);
  if (existing) return existing;
  const font = opentype.parse(fontBytesFromDataUrl(dataUrl));
  parsedFonts.set(key, font);
  while (parsedFonts.size > 8) {
    const oldest = parsedFonts.keys().next().value;
    if (oldest) parsedFonts.delete(oldest);
    else break;
  }
  return font;
}

/** Parse once at import time in the UI, so invalid font files never replace a working font. */
export function getOpenTypeFontName(dataUrl: string): string {
  const font = getParsedFont(dataUrl);
  const names = font.names;
  const name = names?.fullName?.en ?? names?.fontFamily?.en ?? names?.familyName?.en;
  return typeof name === 'string' && name.trim() ? name.trim() : 'Imported OpenType Font';
}

function createGlyphShapes(font: Font, text: string, size: number): THREE.Shape[] {
  const pathData = font.getPath(text, 0, 0, size, {
    kerning: true,
    features: { liga: true, rlig: true },
  });
  const path = new THREE.ShapePath();
  let hasContour = false;
  for (const command of pathData.commands) {
    const c = command as FontPathCommand;
    switch (c.type) {
      case 'M':
        if (hasContour) path.currentPath?.closePath();
        path.moveTo(c.x ?? 0, -(c.y ?? 0));
        hasContour = true;
        break;
      case 'L':
        path.lineTo(c.x ?? 0, -(c.y ?? 0));
        break;
      case 'Q':
        path.quadraticCurveTo(c.x1 ?? 0, -(c.y1 ?? 0), c.x ?? 0, -(c.y ?? 0));
        break;
      case 'C':
        path.bezierCurveTo(
          c.x1 ?? 0, -(c.y1 ?? 0),
          c.x2 ?? 0, -(c.y2 ?? 0),
          c.x ?? 0, -(c.y ?? 0),
        );
        break;
      case 'Z':
        path.currentPath?.closePath();
        break;
    }
  }
  if (hasContour) path.currentPath?.closePath();
  return path.toShapes();
}

/**
 * Creates a single centered, index-grouped BufferGeometry from real OpenType
 * glyph outlines. The resulting mesh remains an ordinary editable Three.js mesh:
 * it can be transformed, sculpted, exported to GLB/OBJ, or rebuilt from text.
 */
export function createOpenTypeTextGeometry(
  text: string,
  fontDataUrl: string,
  options: OpenTypeExtrusionOptions,
): THREE.BufferGeometry | null {
  if (!text.trim() || !fontDataUrl) return null;
  try {
    const font = getParsedFont(fontDataUrl);
    for (const character of text.replace(/[\r\n\t ]/g, '')) {
      if (font.charToGlyph(character).index === 0) return null;
    }
    const size = THREE.MathUtils.clamp(options.fontSize, 0.04, 12);
    const depth = THREE.MathUtils.clamp(options.depth, 0.01, 3);
    const bevelSize = THREE.MathUtils.clamp(options.bevelSize ?? 0.015, 0, Math.min(0.35, depth * 0.45));
    const bevelSegments = Math.round(THREE.MathUtils.clamp(options.bevelSegments ?? 3, 1, 8));
    const lineHeight = Math.max(size * 0.65, options.lineHeight ?? size * 1.18);
    const geometries: THREE.BufferGeometry[] = [];
    const lines = text.split(/\r?\n/);
    lines.forEach((line, index) => {
      if (!line.trim()) return;
      const shapes = createGlyphShapes(font, line, size);
      if (!shapes.length) return;
      const geometry = new THREE.ExtrudeGeometry(shapes, {
        depth,
        steps: 1,
        curveSegments: 10,
        bevelEnabled: bevelSize > 0,
        bevelThickness: Math.min(depth * 0.35, bevelSize * 0.8),
        bevelSize,
        bevelSegments,
      });
      geometry.translate(0, -index * lineHeight, 0);
      geometries.push(geometry);
    });
    if (!geometries.length) return null;
    let merged: THREE.BufferGeometry | null;
    if (geometries.length === 1) {
      merged = geometries[0];
    } else {
      merged = mergeGeometries(geometries, true);
      geometries.forEach((geometry) => geometry.dispose());
    }
    if (!merged) return null;
    const angle = (options.extrusionAngle ?? 60) * Math.PI / 180;
    const shearX = Math.cos(angle) * 0.42;
    const shearY = Math.sin(angle) * 0.42;
    const positions = merged.getAttribute('position') as THREE.BufferAttribute;
    for (let vertex = 0; vertex < positions.count; vertex++) {
      const x = positions.getX(vertex);
      const y = positions.getY(vertex);
      const z = positions.getZ(vertex);
      positions.setXYZ(vertex, x + z * shearX, y + z * shearY, z);
    }
    positions.needsUpdate = true;
    merged.computeVertexNormals();
    merged.computeBoundingBox();
    const bounds = merged.boundingBox;
    if (bounds) {
      merged.translate(
        -(bounds.min.x + bounds.max.x) * 0.5,
        -(bounds.min.y + bounds.max.y) * 0.5,
        -bounds.min.z,
      );
    }
    merged.computeBoundingSphere();
    return merged;
  } catch {
    return null;
  }
}

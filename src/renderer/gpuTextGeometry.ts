import earcut from 'earcut';
import type { Font, PathCommand } from 'opentype.js';
import type { GpuVectorPoint } from './gpuVectorGeometry';
import { tessellateGpuStroke } from './gpuVectorGeometry';

export interface GpuTextGeometry {
  contours: GpuVectorPoint[][];
  fillTriangles: GpuVectorPoint[];
  strokeTriangles: GpuVectorPoint[];
  advanceWidth: number;
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
}

function appendQuadratic(
  output: GpuVectorPoint[],
  start: GpuVectorPoint,
  control: GpuVectorPoint,
  end: GpuVectorPoint,
  steps = 8,
): void {
  for (let step = 1; step <= steps; step++) {
    const t = step / steps;
    const inv = 1 - t;
    output.push({
      x: inv * inv * start.x + 2 * inv * t * control.x + t * t * end.x,
      y: inv * inv * start.y + 2 * inv * t * control.y + t * t * end.y,
    });
  }
}

function appendCubic(
  output: GpuVectorPoint[],
  start: GpuVectorPoint,
  control1: GpuVectorPoint,
  control2: GpuVectorPoint,
  end: GpuVectorPoint,
  steps = 10,
): void {
  for (let step = 1; step <= steps; step++) {
    const t = step / steps;
    const inv = 1 - t;
    output.push({
      x: inv ** 3 * start.x + 3 * inv ** 2 * t * control1.x + 3 * inv * t ** 2 * control2.x + t ** 3 * end.x,
      y: inv ** 3 * start.y + 3 * inv ** 2 * t * control1.y + 3 * inv * t ** 2 * control2.y + t ** 3 * end.y,
    });
  }
}

function contourArea(points: GpuVectorPoint[]): number {
  let area = 0;
  for (let index = 0; index < points.length; index++) {
    const next = points[(index + 1) % points.length];
    area += points[index].x * next.y - next.x * points[index].y;
  }
  return area * 0.5;
}

function insidePolygon(point: GpuVectorPoint, polygon: GpuVectorPoint[]): boolean {
  let inside = false;
  for (let current = 0, previous = polygon.length - 1; current < polygon.length; previous = current++) {
    const a = polygon[current];
    const b = polygon[previous];
    const crosses = ((a.y > point.y) !== (b.y > point.y)) &&
      point.x < ((b.x - a.x) * (point.y - a.y)) / ((b.y - a.y) || 1e-12) + a.x;
    if (crosses) inside = !inside;
  }
  return inside;
}

function normalizeContour(points: GpuVectorPoint[]): GpuVectorPoint[] {
  const output: GpuVectorPoint[] = [];
  for (const point of points) {
    const previous = output[output.length - 1];
    if (!previous || Math.hypot(point.x - previous.x, point.y - previous.y) > 0.0005) {
      output.push(point);
    }
  }
  if (output.length > 2) {
    const first = output[0];
    const last = output[output.length - 1];
    if (Math.hypot(first.x - last.x, first.y - last.y) < 0.001) output.pop();
  }
  return output.length >= 3 && Math.abs(contourArea(output)) > 0.0001 ? output : [];
}

function commandsToContours(commands: PathCommand[]): GpuVectorPoint[][] {
  const contours: GpuVectorPoint[][] = [];
  let current: GpuVectorPoint[] = [];
  let pen: GpuVectorPoint | null = null;
  const finish = () => {
    const normalized = normalizeContour(current);
    if (normalized.length >= 3) contours.push(normalized);
    current = [];
    pen = null;
  };

  for (const command of commands) {
    if (command.type === 'M') {
      if (current.length) finish();
      pen = { x: command.x, y: command.y };
      current.push(pen);
    } else if (command.type === 'L') {
      if (!pen) {
        pen = { x: command.x, y: command.y };
        current.push(pen);
      } else {
        pen = { x: command.x, y: command.y };
        current.push(pen);
      }
    } else if (command.type === 'Q') {
      if (!pen) continue;
      const end = { x: command.x, y: command.y };
      appendQuadratic(current, pen, { x: command.x1, y: command.y1 }, end);
      pen = end;
    } else if (command.type === 'C') {
      if (!pen) continue;
      const end = { x: command.x, y: command.y };
      appendCubic(
        current,
        pen,
        { x: command.x1, y: command.y1 },
        { x: command.x2, y: command.y2 },
        end,
      );
      pen = end;
    } else if (command.type === 'Z') {
      finish();
    }
  }
  if (current.length) finish();
  return contours;
}

/** Triangulate glyph contours while preserving counters such as O, P, A, B and e. */
function triangulateGlyphContours(contours: GpuVectorPoint[][]): GpuVectorPoint[] {
  const parents = contours.map(() => -1);
  const absoluteAreas = contours.map((contour) => Math.abs(contourArea(contour)));

  for (let child = 0; child < contours.length; child++) {
    const point = contours[child][0];
    let parentArea = Number.POSITIVE_INFINITY;
    for (let candidate = 0; candidate < contours.length; candidate++) {
      if (candidate === child || absoluteAreas[candidate] <= absoluteAreas[child]) continue;
      if (absoluteAreas[candidate] >= parentArea) continue;
      if (insidePolygon(point, contours[candidate])) {
        parents[child] = candidate;
        parentArea = absoluteAreas[candidate];
      }
    }
  }

  const depthOf = (index: number): number => {
    let depth = 0;
    let parent = parents[index];
    let guard = contours.length + 1;
    while (parent >= 0 && guard-- > 0) {
      depth++;
      parent = parents[parent];
    }
    return depth;
  };

  const output: GpuVectorPoint[] = [];
  for (let outerIndex = 0; outerIndex < contours.length; outerIndex++) {
    if (depthOf(outerIndex) % 2 !== 0) continue;
    const rings = [contours[outerIndex]];
    for (let holeIndex = 0; holeIndex < contours.length; holeIndex++) {
      if (parents[holeIndex] === outerIndex && depthOf(holeIndex) % 2 === 1) {
        rings.push(contours[holeIndex]);
      }
    }

    const flat: number[] = [];
    const holeIndices: number[] = [];
    for (let ringIndex = 0; ringIndex < rings.length; ringIndex++) {
      if (ringIndex > 0) holeIndices.push(flat.length / 2);
      for (const point of rings[ringIndex]) flat.push(point.x, point.y);
    }
    const triangles = earcut(flat, holeIndices, 2);
    for (const index of triangles) {
      output.push({ x: flat[index * 2], y: flat[index * 2 + 1] });
    }
  }
  return output;
}

/** Builds outline geometry for an imported OpenType font without a Canvas text raster pass. */
export function buildGpuTextGeometry(
  font: Font,
  text: string,
  fontSize: number,
  align: 'left' | 'center' | 'right',
  letterSpacing = 0,
  strokeWidth = 0,
): GpuTextGeometry {
  const size = Math.max(1, Math.min(1200, fontSize));
  const options = { kerning: true, letterSpacing };
  const advanceWidth = font.getAdvanceWidth(text, size, options);
  const offsetX = align === 'center' ? -advanceWidth / 2 : align === 'right' ? -advanceWidth : 0;
  const baseline = ((font.ascender + font.descender) / (2 * Math.max(1, font.unitsPerEm))) * size;
  const path = font.getPath(text, offsetX, baseline, size, options);
  const contours = commandsToContours(path.commands);
  const fillTriangles = triangulateGlyphContours(contours);
  const strokeTriangles: GpuVectorPoint[] = [];
  if (strokeWidth > 0) {
    for (const contour of contours) {
      strokeTriangles.push(...tessellateGpuStroke(contour, strokeWidth, true));
    }
  }

  const allPoints = contours.flat();
  const bounds = allPoints.length
    ? {
        minX: Math.min(...allPoints.map((point) => point.x)),
        minY: Math.min(...allPoints.map((point) => point.y)),
        maxX: Math.max(...allPoints.map((point) => point.x)),
        maxY: Math.max(...allPoints.map((point) => point.y)),
      }
    : { minX: offsetX, minY: -size, maxX: offsetX + advanceWidth, maxY: 0 };

  return { contours, fillTriangles, strokeTriangles, advanceWidth, bounds };
}

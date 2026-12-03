import type { PathPoint, ShapeLayerProps } from '../types/editor';

export interface GpuVectorPoint {
  x: number;
  y: number;
}

function cross(a: GpuVectorPoint, b: GpuVectorPoint, c: GpuVectorPoint): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function polygonArea(points: GpuVectorPoint[]): number {
  let area = 0;
  for (let index = 0; index < points.length; index++) {
    const a = points[index];
    const b = points[(index + 1) % points.length];
    area += a.x * b.y - b.x * a.y;
  }
  return area * 0.5;
}

function pointInTriangle(point: GpuVectorPoint, a: GpuVectorPoint, b: GpuVectorPoint, c: GpuVectorPoint): boolean {
  const ab = cross(a, b, point);
  const bc = cross(b, c, point);
  const ca = cross(c, a, point);
  const hasNegative = ab < -1e-5 || bc < -1e-5 || ca < -1e-5;
  const hasPositive = ab > 1e-5 || bc > 1e-5 || ca > 1e-5;
  return !(hasNegative && hasPositive);
}

/** Ear-clipping triangulation for simple, non-self-intersecting filled paths. */
export function triangulateGpuPolygon(points: GpuVectorPoint[]): GpuVectorPoint[] {
  if (points.length < 3) return [];
  const vertices = points.filter((point, index) => {
    const previous = points[(index + points.length - 1) % points.length];
    return Math.hypot(point.x - previous.x, point.y - previous.y) > 0.001;
  });
  if (vertices.length < 3) return [];
  const orientation = polygonArea(vertices) >= 0 ? 1 : -1;
  const indices = vertices.map((_, index) => index);
  const triangles: GpuVectorPoint[] = [];
  let guard = vertices.length * vertices.length;

  while (indices.length > 3 && guard-- > 0) {
    let clipped = false;
    for (let position = 0; position < indices.length; position++) {
      const previousIndex = indices[(position + indices.length - 1) % indices.length];
      const currentIndex = indices[position];
      const nextIndex = indices[(position + 1) % indices.length];
      const a = vertices[previousIndex];
      const b = vertices[currentIndex];
      const c = vertices[nextIndex];
      if (cross(a, b, c) * orientation <= 1e-5) continue;

      let containsVertex = false;
      for (const candidateIndex of indices) {
        if (candidateIndex === previousIndex || candidateIndex === currentIndex || candidateIndex === nextIndex) continue;
        if (pointInTriangle(vertices[candidateIndex], a, b, c)) {
          containsVertex = true;
          break;
        }
      }
      if (containsVertex) continue;

      if (orientation > 0) triangles.push(a, b, c);
      else triangles.push(c, b, a);
      indices.splice(position, 1);
      clipped = true;
      break;
    }
    if (!clipped) break;
  }

  if (indices.length === 3) {
    const [a, b, c] = indices.map((index) => vertices[index]);
    if (orientation > 0) triangles.push(a, b, c);
    else triangles.push(c, b, a);
  }
  return triangles;
}

/** Build a triangle-list outline using expanded segment quads. */
export function tessellateGpuStroke(
  points: GpuVectorPoint[],
  width: number,
  closed = false,
): GpuVectorPoint[] {
  const half = Math.max(0.25, Math.min(500, width)) / 2;
  if (points.length < 2) return [];
  const segmentCount = closed ? points.length : points.length - 1;
  const output: GpuVectorPoint[] = [];
  for (let index = 0; index < segmentCount; index++) {
    const a = points[index];
    const b = points[(index + 1) % points.length];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    if (length < 0.001) continue;
    const nx = (-dy / length) * half;
    const ny = (dx / length) * half;
    const a0 = { x: a.x + nx, y: a.y + ny };
    const a1 = { x: a.x - nx, y: a.y - ny };
    const b0 = { x: b.x + nx, y: b.y + ny };
    const b1 = { x: b.x - nx, y: b.y - ny };
    output.push(a0, a1, b0, b0, a1, b1);
  }
  return output;
}

function regularPolygon(width: number, height: number, count: number, innerRatio = 1): GpuVectorPoint[] {
  const radius = Math.min(width, height) / 2;
  return Array.from({ length: count }, (_, index) => {
    const angle = (index / count) * Math.PI * 2 - Math.PI / 2;
    const r = radius * (innerRatio === 1 ? 1 : index % 2 === 0 ? 1 : innerRatio);
    return { x: Math.cos(angle) * r * (width / Math.max(1, Math.min(width, height))), y: Math.sin(angle) * r * (height / Math.max(1, Math.min(width, height))) };
  });
}

function cubic(
  a: GpuVectorPoint, b: GpuVectorPoint, c: GpuVectorPoint, d: GpuVectorPoint,
  steps: number,
): GpuVectorPoint[] {
  const output: GpuVectorPoint[] = [];
  for (let index = 1; index <= steps; index++) {
    const t = index / steps;
    const inv = 1 - t;
    output.push({
      x: inv ** 3 * a.x + 3 * inv ** 2 * t * b.x + 3 * inv * t ** 2 * c.x + t ** 3 * d.x,
      y: inv ** 3 * a.y + 3 * inv ** 2 * t * b.y + 3 * inv * t ** 2 * c.y + t ** 3 * d.y,
    });
  }
  return output;
}

export function buildGpuShapeOutline(
  shapeType: ShapeLayerProps['shapeType'],
  width: number,
  height: number,
  cornerRadius = 0,
  sides = 6,
): GpuVectorPoint[] {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const l = -w / 2;
  const r = w / 2;
  const t = -h / 2;
  const b = h / 2;
  const polygon = (...items: GpuVectorPoint[]) => items;
  switch (shapeType) {
    case 'circle':
    case 'ring':
      return Array.from({ length: 96 }, (_, index) => {
        const a = (index / 96) * Math.PI * 2;
        const radius = Math.min(w, h) / 2;
        return { x: Math.cos(a) * radius, y: Math.sin(a) * radius };
      });
    case 'ellipse':
      return Array.from({ length: 96 }, (_, index) => {
        const a = (index / 96) * Math.PI * 2;
        return { x: Math.cos(a) * w / 2, y: Math.sin(a) * h / 2 };
      });
    case 'polygon': return regularPolygon(w, h, Math.max(3, Math.min(32, Math.round(sides))));
    case 'triangle': return polygon({ x: 0, y: t }, { x: r, y: b }, { x: l, y: b });
    case 'diamond': return polygon({ x: 0, y: t }, { x: r, y: 0 }, { x: 0, y: b }, { x: l, y: 0 });
    case 'pentagon': return regularPolygon(w, h, 5);
    case 'hexagon': return regularPolygon(w, h, 6);
    case 'heptagon': return regularPolygon(w, h, 7);
    case 'octagon': return regularPolygon(w, h, 8);
    case 'star': return regularPolygon(w, h, 10, 0.43);
    case 'star-6': return regularPolygon(w, h, 12, 0.48);
    case 'burst': return regularPolygon(w, h, 24, 0.55);
    case 'arrow':
      return polygon(
        { x: l, y: -h * 0.18 }, { x: w * 0.08, y: -h * 0.18 },
        { x: w * 0.08, y: -h * 0.42 }, { x: r, y: 0 },
        { x: w * 0.08, y: h * 0.42 }, { x: w * 0.08, y: h * 0.18 },
        { x: l, y: h * 0.18 },
      );
    case 'chevron':
      return polygon({ x: l, y: t }, { x: -w * 0.12, y: t }, { x: r, y: 0 }, { x: -w * 0.12, y: b }, { x: l, y: b }, { x: w * 0.05, y: 0 });
    case 'cross':
    case 'plus': {
      const axis = shapeType === 'cross' ? 0.18 : 0.16;
      return polygon(
        { x: -w * axis, y: t }, { x: w * axis, y: t }, { x: w * axis, y: -h * axis },
        { x: r, y: -h * axis }, { x: r, y: h * axis }, { x: w * axis, y: h * axis },
        { x: w * axis, y: b }, { x: -w * axis, y: b }, { x: -w * axis, y: h * axis },
        { x: l, y: h * axis }, { x: l, y: -h * axis }, { x: -w * axis, y: -h * axis },
      );
    }
    case 'minus': return polygon({ x: l, y: -h * 0.16 }, { x: r, y: -h * 0.16 }, { x: r, y: h * 0.16 }, { x: l, y: h * 0.16 });
    case 'trapezoid': return polygon({ x: -w * 0.32, y: t }, { x: w * 0.32, y: t }, { x: r, y: b }, { x: l, y: b });
    case 'parallelogram': return polygon({ x: -w * 0.28, y: t }, { x: r, y: t }, { x: w * 0.28, y: b }, { x: l, y: b });
    case 'speech-bubble':
      return polygon({ x: l, y: t }, { x: r, y: t }, { x: r, y: h * 0.24 }, { x: w * 0.12, y: h * 0.24 }, { x: -w * 0.04, y: b }, { x: -w * 0.08, y: h * 0.24 }, { x: l, y: h * 0.24 });
    case 'lightning':
      return polygon({ x: w * 0.08, y: t }, { x: -w * 0.28, y: h * 0.08 }, { x: -w * 0.02, y: h * 0.08 }, { x: -w * 0.16, y: b }, { x: w * 0.3, y: -h * 0.12 }, { x: w * 0.04, y: -h * 0.12 });
    case 'heart': {
      const output: GpuVectorPoint[] = [{ x: 0, y: h * 0.42 }];
      output.push(...cubic(output[0], { x: -w * 0.12, y: h * 0.28 }, { x: -w * 0.5, y: -h * 0.02 }, { x: -w * 0.46, y: -h * 0.24 }, 12));
      output.push(...cubic(output[output.length - 1], { x: -w * 0.42, y: -h * 0.54 }, { x: -w * 0.08, y: -h * 0.53 }, { x: 0, y: -h * 0.28 }, 12));
      output.push(...cubic(output[output.length - 1], { x: w * 0.08, y: -h * 0.53 }, { x: w * 0.42, y: -h * 0.54 }, { x: w * 0.46, y: -h * 0.24 }, 12));
      output.push(...cubic(output[output.length - 1], { x: w * 0.5, y: -h * 0.02 }, { x: w * 0.12, y: h * 0.28 }, { x: 0, y: h * 0.42 }, 12));
      return output;
    }
    case 'cloud': {
      const output: GpuVectorPoint[] = [{ x: -w * 0.38, y: h * 0.22 }];
      output.push(...cubic(output[0], { x: -w * 0.57, y: h * 0.08 }, { x: -w * 0.49, y: -h * 0.19 }, { x: -w * 0.25, y: -h * 0.2 }, 12));
      output.push(...cubic(output[output.length - 1], { x: -w * 0.18, y: -h * 0.49 }, { x: w * 0.2, y: -h * 0.5 }, { x: w * 0.28, y: -h * 0.2 }, 12));
      output.push(...cubic(output[output.length - 1], { x: w * 0.57, y: -h * 0.22 }, { x: w * 0.59, y: h * 0.16 }, { x: w * 0.34, y: h * 0.25 }, 12));
      output.push(...cubic(output[output.length - 1], { x: w * 0.27, y: h * 0.49 }, { x: -w * 0.12, y: h * 0.47 }, { x: -w * 0.2, y: h * 0.25 }, 12));
      return output;
    }
    case 'rounded-rect': {
      const radius = Math.max(0, Math.min(cornerRadius || 28, Math.min(w, h) / 2));
      const output: GpuVectorPoint[] = [];
      const corners = [
        { cx: r - radius, cy: t + radius, start: -Math.PI / 2 },
        { cx: r - radius, cy: b - radius, start: 0 },
        { cx: l + radius, cy: b - radius, start: Math.PI / 2 },
        { cx: l + radius, cy: t + radius, start: Math.PI },
      ];
      for (const corner of corners) {
        for (let step = 0; step <= 8; step++) {
          const angle = corner.start + (step / 8) * Math.PI / 2;
          output.push({ x: corner.cx + Math.cos(angle) * radius, y: corner.cy + Math.sin(angle) * radius });
        }
      }
      return output;
    }
    case 'line': return [{ x: l, y: b }, { x: r, y: t }];
    case 'rect':
    case 'lower-third':
    default: return polygon({ x: l, y: t }, { x: r, y: t }, { x: r, y: b }, { x: l, y: b });
  }
}

export function sampleGpuPath(points: PathPoint[], closed: boolean, curveSteps = 10): GpuVectorPoint[] {
  if (points.length < 2) return points.map((point) => ({ x: point.x, y: point.y }));
  const output: GpuVectorPoint[] = [{ x: points[0].x, y: points[0].y }];
  const segmentCount = closed ? points.length : points.length - 1;
  for (let index = 0; index < segmentCount; index++) {
    const start = points[index];
    const end = points[(index + 1) % points.length];
    const hasCurve = start.handleOutX !== undefined && start.handleOutY !== undefined &&
      end.handleInX !== undefined && end.handleInY !== undefined;
    if (hasCurve) {
      output.push(...cubic(
        { x: start.x, y: start.y },
        { x: start.handleOutX!, y: start.handleOutY! },
        { x: end.handleInX!, y: end.handleInY! },
        { x: end.x, y: end.y },
        curveSteps,
      ));
    } else {
      output.push({ x: end.x, y: end.y });
    }
  }
  if (closed && output.length > 1) output.pop();
  return output;
}

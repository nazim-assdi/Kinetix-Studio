import type { TimelineTransitionDirection } from '../types/editor';

type Point2 = { x: number; y: number };
type Point3 = { x: number; y: number; z: number };

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));

function getFlipAxis(direction: TimelineTransitionDirection): Point3 {
  const directionVector: Record<TimelineTransitionDirection, Point2> = {
    left: { x: -1, y: 0 },
    right: { x: 1, y: 0 },
    up: { x: 0, y: -1 },
    down: { x: 0, y: 1 },
    'top-left': { x: -0.7071, y: -0.7071 },
    'top-right': { x: 0.7071, y: -0.7071 },
    'bottom-left': { x: -0.7071, y: 0.7071 },
    'bottom-right': { x: 0.7071, y: 0.7071 },
    center: { x: 1, y: 0 },
  };
  const vector = directionVector[direction];
  const axis = { x: -vector.y, y: vector.x, z: 0 };
  const length = Math.hypot(axis.x, axis.y) || 1;
  return { x: axis.x / length, y: axis.y / length, z: 0 };
}

function rotateAroundAxis(point: Point3, axis: Point3, angle: number): Point3 {
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  const dot = axis.x * point.x + axis.y * point.y + axis.z * point.z;
  const cross = {
    x: axis.y * point.z - axis.z * point.y,
    y: axis.z * point.x - axis.x * point.z,
    z: axis.x * point.y - axis.y * point.x,
  };
  const remainder = 1 - cosine;
  return {
    x: point.x * cosine + cross.x * sine + axis.x * dot * remainder,
    y: point.y * cosine + cross.y * sine + axis.y * dot * remainder,
    z: point.z * cosine + cross.z * sine + axis.z * dot * remainder,
  };
}

function projectPoint(
  point: Point3,
  axis: Point3,
  angle: number,
  width: number,
  height: number,
  focalLength: number,
  depthBias: number
): Point2 {
  const rotated = rotateAroundAxis(point, axis, angle);
  const depth = rotated.z + depthBias;
  const perspective = focalLength / Math.max(focalLength * 0.35, focalLength - depth);
  return {
    x: width / 2 + rotated.x * perspective,
    y: height / 2 + rotated.y * perspective,
  };
}

function affineForTriangle(
  source: [Point2, Point2, Point2],
  destination: [Point2, Point2, Point2]
): [number, number, number, number, number, number] | null {
  const [p1, p2, p3] = source;
  const [q1, q2, q3] = destination;
  const determinant = p1.x * (p2.y - p3.y) + p2.x * (p3.y - p1.y) + p3.x * (p1.y - p2.y);
  if (Math.abs(determinant) < 1e-6) return null;

  const a = (
    p1.x * (q2.x - q3.x) + p2.x * (q3.x - q1.x) + p3.x * (q1.x - q2.x)
  ) / determinant;
  const c = (
    p1.x * (q2.y - q3.y) + p2.x * (q3.y - q1.y) + p3.x * (q1.y - q2.y)
  ) / determinant;
  const b = (
    p1.y * (q2.x - q3.x) + p2.y * (q3.x - q1.x) + p3.y * (q1.x - q2.x)
  ) / determinant;
  const d = (
    p1.y * (q2.y - q3.y) + p2.y * (q3.y - q1.y) + p3.y * (q1.y - q2.y)
  ) / determinant;
  const e = (
    q1.x * (p2.x * p3.y - p3.x * p2.y) +
    q2.x * (p3.x * p1.y - p1.x * p3.y) +
    q3.x * (p1.x * p2.y - p2.x * p1.y)
  ) / determinant;
  const f = (
    q1.y * (p2.x * p3.y - p3.x * p2.y) +
    q2.y * (p3.x * p1.y - p1.x * p3.y) +
    q3.y * (p1.x * p2.y - p2.x * p1.y)
  ) / determinant;
  return [a, b, c, d, e, f];
}

function drawTexturedTriangle(
  context: CanvasRenderingContext2D,
  image: CanvasImageSource,
  source: [Point2, Point2, Point2],
  destination: [Point2, Point2, Point2]
): void {
  const matrix = affineForTriangle(source, destination);
  if (!matrix) return;
  const sx = Math.min(source[0].x, source[1].x, source[2].x);
  const sy = Math.min(source[0].y, source[1].y, source[2].y);
  const ex = Math.max(source[0].x, source[1].x, source[2].x);
  const ey = Math.max(source[0].y, source[1].y, source[2].y);

  context.save();
  context.beginPath();
  context.moveTo(destination[0].x, destination[0].y);
  context.lineTo(destination[1].x, destination[1].y);
  context.lineTo(destination[2].x, destination[2].y);
  context.closePath();
  context.clip();
  context.transform(matrix[0], matrix[1], matrix[2], matrix[3], matrix[4], matrix[5]);
  context.drawImage(image, sx, sy, Math.max(0.01, ex - sx), Math.max(0.01, ey - sy),
    sx, sy, Math.max(0.01, ex - sx), Math.max(0.01, ey - sy));
  context.restore();
}

function drawCardSurface(
  context: CanvasRenderingContext2D,
  image: CanvasImageSource,
  width: number,
  height: number,
  axis: Point3,
  angle: number,
  depthBias: number,
  opacity: number
): void {
  const columns = Math.max(8, Math.min(14, Math.round(width / 42)));
  const rows = Math.max(5, Math.min(10, Math.round(height / 34)));
  const focalLength = Math.max(width, height) * 1.75;
  const toProjected = (x: number, y: number) => projectPoint(
    { x: x - width / 2, y: y - height / 2, z: 0 },
    axis, angle, width, height, focalLength, depthBias
  );

  context.save();
  context.globalAlpha *= clamp01(opacity);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  for (let row = 0; row < rows; row++) {
    const y0 = row * height / rows;
    const y1 = (row + 1) * height / rows;
    for (let column = 0; column < columns; column++) {
      const x0 = column * width / columns;
      const x1 = (column + 1) * width / columns;
      const topLeft = toProjected(x0, y0);
      const topRight = toProjected(x1, y0);
      const bottomLeft = toProjected(x0, y1);
      const bottomRight = toProjected(x1, y1);
      drawTexturedTriangle(context, image,
        [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x0, y: y1 }],
        [topLeft, topRight, bottomLeft]);
      drawTexturedTriangle(context, image,
        [{ x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }],
        [topRight, bottomRight, bottomLeft]);
    }
  }
  context.restore();
}

/**
 * Perspective-correct 3D card flip. Each image is a textured planar mesh
 * rotated around a true 3D axis and projected with a pinhole camera.
 */
export function draw3DCardFlipTransition(
  context: CanvasRenderingContext2D,
  outgoing: CanvasImageSource,
  incoming: CanvasImageSource,
  width: number,
  height: number,
  progress: number,
  direction: TimelineTransitionDirection,
  intensity = 1
): void {
  const p = clamp01(progress);
  const strength = Math.max(0.5, Math.min(1.8, Number.isFinite(intensity) ? intensity : 1));
  const eased = p * p * (3 - 2 * p);
  const axis = getFlipAxis(direction);
  const directionSign = direction === 'left' || direction === 'up' ||
    direction === 'top-left' || direction === 'top-right' ? -1 : 1;
  const halfTurn = Math.PI / 2 * strength;

  context.save();
  context.beginPath();
  context.rect(0, 0, width, height);
  context.clip();

  // A soft floor shadow makes the card's changing depth legible.
  const shadow = Math.sin(Math.PI * eased) * 0.24;
  if (shadow > 0.001) {
    const gradient = context.createRadialGradient(
      width / 2, height / 2, Math.min(width, height) * 0.12,
      width / 2, height / 2, Math.max(width, height) * 0.7
    );
    gradient.addColorStop(0, 'rgba(0,0,0,' + shadow.toFixed(4) + ')');
    gradient.addColorStop(1, 'rgba(0,0,0,0)');
    context.save();
    context.fillStyle = gradient;
    context.fillRect(0, 0, width, height);
    context.restore();
  }

  const outgoingAngle = -directionSign * halfTurn * eased;
  const incomingAngle = directionSign * halfTurn * (1 - eased);
  const depth = Math.max(width, height) * 0.12 * Math.sin(Math.PI * eased);
  drawCardSurface(context, outgoing, width, height, axis, outgoingAngle, -depth * 0.22, 1);
  drawCardSurface(context, incoming, width, height, axis, incomingAngle, depth * 0.22, 1);
  context.restore();
}

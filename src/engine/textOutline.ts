export interface TextOutlinePoint {
  x: number;
  y: number;
}
export interface TextOutlineContour {
  points: TextOutlinePoint[];
  length: number;
}

function vertexKey(x: number, y: number, width: number): number {
  return y * (width + 1) + x;
}

function simplifyContour(points: TextOutlinePoint[]): TextOutlinePoint[] {
  if (points.length <= 4) return points;
  const result: TextOutlinePoint[] = [];
  for (let index = 0; index < points.length; index += 1) {
    const previous = points[(index - 1 + points.length) % points.length];
    const current = points[index];
    const next = points[(index + 1) % points.length];
    const cross = (current.x - previous.x) * (next.y - current.y)
      - (current.y - previous.y) * (next.x - current.x);
    if (Math.abs(cross) > 0.0001) result.push(current);
  }
  return result.length >= 3 ? result : points;
}

function calculateClosedLength(points: TextOutlinePoint[]): number {
  let total = 0;
  for (let index = 1; index < points.length; index += 1) {
    total += Math.hypot(points[index].x - points[index - 1].x, points[index].y - points[index - 1].y);
  }
  if (points.length > 2) {
    total += Math.hypot(points[0].x - points[points.length - 1].x, points[0].y - points[points.length - 1].y);
  }
  return total;
}

/**
 * Traces the outside and counter contours of an alpha mask into closed
 * polylines. At 3–4x sampling this gives a detailed, cacheable glyph outline
 * for system fonts that do not expose their native OpenType path data.
 */
export function traceAlphaContours(
  alpha: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  threshold = 96,
): TextOutlineContour[] {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || alpha.length < width * height) {
    return [];
  }
  const mask = new Uint8Array(width * height);
  const cutoff = Math.max(1, Math.min(255, Math.round(threshold)));
  for (let index = 0; index < mask.length; index += 1) mask[index] = alpha[index] >= cutoff ? 1 : 0;
  const filled = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height && mask[y * width + x] === 1;

  type Edge = { start: number; end: number; x1: number; y1: number; x2: number; y2: number; direction: number };
  const edges: Edge[] = [];
  const outgoing = new Map<number, number[]>();
  const addEdge = (x1: number, y1: number, x2: number, y2: number, direction: number) => {
    const start = vertexKey(x1, y1, width);
    const end = vertexKey(x2, y2, width);
    const edgeIndex = edges.length;
    edges.push({ start, end, x1, y1, x2, y2, direction });
    const list = outgoing.get(start);
    if (list) list.push(edgeIndex);
    else outgoing.set(start, [edgeIndex]);
  };

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!filled(x, y)) continue;
      if (!filled(x, y - 1)) addEdge(x, y, x + 1, y, 0);
      if (!filled(x + 1, y)) addEdge(x + 1, y, x + 1, y + 1, 1);
      if (!filled(x, y + 1)) addEdge(x + 1, y + 1, x, y + 1, 2);
      if (!filled(x - 1, y)) addEdge(x, y + 1, x, y, 3);
    }
  }
  if (!edges.length) return [];

  const visited = new Uint8Array(edges.length);
  const contours: TextOutlineContour[] = [];
  const turnPriority = [1, 0, 3, 2];
  for (let startIndex = 0; startIndex < edges.length; startIndex += 1) {
    if (visited[startIndex]) continue;
    const first = edges[startIndex];
    const points: TextOutlinePoint[] = [];
    let currentIndex = startIndex;
    let closed = false;
    for (let guard = 0; guard <= edges.length; guard += 1) {
      const edge = edges[currentIndex];
      if (visited[currentIndex]) break;
      visited[currentIndex] = 1;
      points.push({ x: edge.x1, y: edge.y1 });
      if (edge.end === first.start) {
        closed = true;
        break;
      }
      const candidates = (outgoing.get(edge.end) ?? []).filter((candidate) => !visited[candidate]);
      if (!candidates.length) break;
      let nextIndex = candidates[0];
      let bestPriority = Number.MAX_SAFE_INTEGER;
      for (const candidateIndex of candidates) {
        const nextDirection = edges[candidateIndex].direction;
        const turn = (nextDirection - edge.direction + 4) % 4;
        const priority = turnPriority.indexOf(turn);
        if (priority < bestPriority) {
          bestPriority = priority;
          nextIndex = candidateIndex;
        }
      }
      currentIndex = nextIndex;
    }
    if (!closed || points.length < 4) continue;
    const simplified = simplifyContour(points);
    const length = calculateClosedLength(simplified);
    if (length > 0.5) {
      contours.push({
        points: [...simplified, { ...simplified[0] }],
        length,
      });
    }
  }
  return contours.sort((a, b) => b.length - a.length);
}

export function normalizeTrimIntervals(
  startPercent: number,
  endPercent: number,
  offsetPercent: number,
): Array<[number, number]> {
  const wrap = (value: number) => ((value % 100) + 100) % 100;
  if (Math.abs(endPercent - startPercent) >= 99.999) return [[0, 100]];
  const start = wrap(startPercent + offsetPercent);
  const end = wrap(endPercent + offsetPercent);
  if (Math.abs(start - end) < 0.0001) return [];
  return end > start ? [[start, end]] : [[start, 100], [0, end]];
}

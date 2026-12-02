/**
 * Shared request budget for nested renderer-backed sampleImage calls.
 *
 * The active set tracks target layer IDs rather than coordinates or sample time:
 * sampling the same layer again while its own rendered frame is being evaluated
 * is a recursive dependency, even when the nested expression asks for another pixel.
 * Different layers can still form valid bounded chains (A -> B -> C).
 */
export interface ExpressionSampleRuntime {
  active: Set<string>;
  depth: number;
  totalRequests: number;
  maxDepth: number;
  maxRequests: number;
}

export function createExpressionSampleRuntime(maxDepth = 32, maxRequests = 512): ExpressionSampleRuntime {
  return {
    active: new Set<string>(),
    depth: 0,
    totalRequests: 0,
    maxDepth: Math.max(1, Math.min(128, Math.floor(maxDepth))),
    maxRequests: Math.max(1, Math.min(8192, Math.floor(maxRequests))),
  };
}

/** Returns an idempotent release function, or null when a cycle/budget is detected. */
export function enterExpressionSample(
  runtime: ExpressionSampleRuntime,
  layerId: string
): (() => void) | null {
  if (!layerId || runtime.active.has(layerId) ||
      runtime.depth >= runtime.maxDepth ||
      runtime.totalRequests >= runtime.maxRequests) {
    return null;
  }
  runtime.active.add(layerId);
  runtime.depth += 1;
  runtime.totalRequests += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    runtime.active.delete(layerId);
    runtime.depth = Math.max(0, runtime.depth - 1);
  };
}

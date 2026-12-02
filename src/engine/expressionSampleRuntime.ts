/**
 * Shared request budget for nested renderer-backed sampleImage calls.
 *
 * Each nested render carries its own ancestry path. This detects true cycles without
 * treating two independent expressions sampling the same layer concurrently as a
 * recursive dependency.
 */
export interface ExpressionSampleRuntime {
  totalRequests: number;
  maxDepth: number;
  maxRequests: number;
  maxObservedDepth: number;
}

export function createExpressionSampleRuntime(maxDepth = 32, maxRequests = 512): ExpressionSampleRuntime {
  return {
    totalRequests: 0,
    maxDepth: Math.max(1, Math.min(128, Math.floor(maxDepth))),
    maxRequests: Math.max(1, Math.min(8192, Math.floor(maxRequests))),
    maxObservedDepth: 0,
  };
}

/**
 * Accepts a request when the target is not already in the caller's expression
 * sampling ancestry and the per-render depth/request budgets have not been reached.
 * The returned idempotent function keeps the same call-site contract as other
 * runtime guards; ancestry itself is immutable and scoped to each nested render.
 */
export function enterExpressionSample(
  runtime: ExpressionSampleRuntime,
  layerId: string,
  ancestorPath: readonly string[] = []
): (() => void) | null {
  if (!layerId || ancestorPath.includes(layerId) ||
      ancestorPath.length >= runtime.maxDepth ||
      runtime.totalRequests >= runtime.maxRequests) {
    return null;
  }
  runtime.totalRequests += 1;
  runtime.maxObservedDepth = Math.max(runtime.maxObservedDepth, ancestorPath.length + 1);
  let released = false;
  return () => { released = true; };
}

export interface AudioSyncAlignment {
  /** Timeline correction to apply to the candidate clip, in seconds. */
  offset: number;
  confidence: number;
  separation: number;
}

/**
 * Aligns two 50 ms RMS audio envelopes using positive energy onsets and
 * normalized cross-correlation. A delayed candidate returns a negative
 * timeline correction so the shared transient lines up with the reference.
 */
export function findAudioAlignment(
  reference: readonly number[],
  candidate: readonly number[],
  windowSeconds: number,
): AudioSyncAlignment {
  if (!Number.isFinite(windowSeconds) || windowSeconds <= 0 ||
      reference.length < 20 || candidate.length < 20) {
    return { offset: 0, confidence: -1, separation: 0 };
  }
  const onset = (values: readonly number[]) => values.map((value, index) =>
    index === 0 ? 0 : Math.max(0, (Number.isFinite(value) ? value : 0) -
      (Number.isFinite(values[index - 1]) ? values[index - 1] : 0))
  );
  const a = onset(reference);
  const b = onset(candidate);
  const maxLag = Math.min(
    600,
    Math.floor(30 / windowSeconds),
    Math.max(0, Math.min(a.length, b.length) - 20),
  );
  let best = { lag: 0, score: -1 };
  const scores: number[] = [];
  for (let lag = -maxLag; lag <= maxLag; lag++) {
    const startA = Math.max(0, -lag);
    const endA = Math.min(a.length, b.length - lag);
    const count = endA - startA;
    if (count < 20) continue;
    let sumA = 0;
    let sumB = 0;
    for (let index = startA; index < endA; index++) {
      sumA += a[index];
      sumB += b[index + lag];
    }
    const meanA = sumA / count;
    const meanB = sumB / count;
    let numerator = 0;
    let varianceA = 0;
    let varianceB = 0;
    for (let index = startA; index < endA; index++) {
      const da = a[index] - meanA;
      const db = b[index + lag] - meanB;
      numerator += da * db;
      varianceA += da * da;
      varianceB += db * db;
    }
    const score = varianceA > 1e-10 && varianceB > 1e-10
      ? numerator / Math.sqrt(varianceA * varianceB)
      : -1;
    scores.push(score);
    if (score > best.score) best = { lag, score };
  }
  scores.sort((left, right) => left - right);
  const median = scores.length ? scores[Math.floor(scores.length / 2)] : -1;
  return {
    offset: -best.lag * windowSeconds,
    confidence: best.score,
    separation: best.score - median,
  };
}

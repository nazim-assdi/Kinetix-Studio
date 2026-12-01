export interface GeminiWordInfo {
  type?: string;
  text?: unknown;
  speaker?: unknown;
  start_offset?: unknown;
  end_offset?: unknown;
}

export interface TimedCaptionCue {
  id: string;
  start: number;
  end: number;
  text: string;
  speaker?: string;
}

function parseOffset(value: unknown): number {
  if (typeof value === 'number') return value;
  if (typeof value !== 'string') return NaN;
  const match = value.trim().match(/^(-?\d+(?:\.\d+)?)(?:s)?$/i);
  return match ? Number(match[1]) : NaN;
}

/** Converts real Gemini word_info annotations to readable subtitle cues. */
export function groupGeminiWordAnnotations(
  annotations: GeminiWordInfo[],
  idPrefix = 'ai_caption'
): TimedCaptionCue[] {
  const words = annotations
    .filter((annotation) => annotation.type === 'word_info')
    .map((annotation) => ({
      text: String(annotation.text ?? '').trim(),
      start: parseOffset(annotation.start_offset),
      end: parseOffset(annotation.end_offset),
      speaker: typeof annotation.speaker === 'string' ? annotation.speaker : undefined,
    }))
    .filter((word) =>
      word.text.length > 0 &&
      Number.isFinite(word.start) &&
      Number.isFinite(word.end) &&
      word.start >= 0 &&
      word.end > word.start
    )
    .sort((a, b) => a.start - b.start);

  const cues: TimedCaptionCue[] = [];
  let group: typeof words = [];
  const flush = () => {
    if (!group.length) return;
    const speakers = [...new Set(group.map((word) => word.speaker).filter(Boolean))];
    cues.push({
      id: idPrefix + '_' + cues.length,
      start: Math.max(0, group[0].start),
      end: group[group.length - 1].end,
      text: group.map((word) => word.text).join(' ').replace(/\s+([,.!?;:])/g, '$1'),
      ...(speakers.length === 1 ? { speaker: speakers[0] } : {}),
    });
    group = [];
  };

  for (const word of words) {
    const previous = group[group.length - 1];
    const gap = previous ? word.start - previous.end : 0;
    const sentenceEnded = previous ? /[.!?]["')\]]?$/.test(previous.text) : false;
    const speakerChanged = previous && previous.speaker !== word.speaker;
    if (group.length && (
      gap > 0.75 ||
      word.end - group[0].start > 4.2 ||
      speakerChanged ||
      (sentenceEnded && group.length >= 3)
    )) flush();
    group.push(word);
  }
  flush();
  return cues;
}

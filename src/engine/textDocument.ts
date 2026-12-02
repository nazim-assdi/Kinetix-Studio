import type { TextDocument, TextLayerProps, TextStyleRange, TextParagraphStyle } from '../types/editor';

export function createTextDocument(props: TextLayerProps, width = 0, height = 0): TextDocument {
  const document = props.document;
  if (document) return cloneTextDocument(document);
  return {
    text: props.text,
    fontFamily: props.fontFamily ?? 'Plus Jakarta Sans',
    fontSize: props.fontSize,
    fontWeight: props.fontWeight,
    fillColor: props.color,
    strokeColor: props.strokeColor ?? '#0F172A',
    strokeWidth: props.strokeWidth ?? 0,
    tracking: props.letterSpacing,
    leading: props.fontSize * 1.2,
    justification: props.align,
    baselineShift: 0,
    fauxBold: false,
    fauxItalic: false,
    applyFill: true,
    applyStroke: (props.strokeWidth ?? 0) > 0,
    boxText: false,
    boxWidth: width,
    boxHeight: height,
    characterStyles: [],
    paragraphStyles: [],
  };
}

export function cloneTextDocument(document: TextDocument): TextDocument {
  return {
    ...document,
    characterStyles: (document.characterStyles ?? []).map((range) => ({ ...range, style: { ...range.style } })),
    paragraphStyles: (document.paragraphStyles ?? []).map((range) => ({ ...range })),
  };
}

export function normalizeTextDocument(value: unknown, fallback: TextLayerProps): TextDocument {
  const base = createTextDocument(fallback);
  if (typeof value === 'string') return { ...base, text: value };
  if (!value || typeof value !== 'object') return base;
  const candidate = value as Partial<TextDocument>;
  const text = typeof candidate.text === 'string' ? candidate.text : base.text;
  return {
    ...base,
    ...candidate,
    text,
    characterStyles: Array.isArray(candidate.characterStyles)
      ? candidate.characterStyles.filter((range): range is TextStyleRange =>
          Number.isFinite(range?.start) && Number.isFinite(range?.end) && !!range?.style
        ).map((range) => ({ ...range, start: Math.max(0, Math.min(text.length, range.start)), end: Math.max(0, Math.min(text.length, range.end)), style: { ...range.style } }))
      : base.characterStyles,
    paragraphStyles: Array.isArray(candidate.paragraphStyles)
      ? candidate.paragraphStyles.filter((range): range is TextParagraphStyle =>
          Number.isFinite(range?.start) && Number.isFinite(range?.end)
        ).map((range) => ({ ...range, start: Math.max(0, Math.min(text.length, range.start)), end: Math.max(0, Math.min(text.length, range.end)) }))
      : base.paragraphStyles,
  };
}

export function getTextCharacterStyle(document: TextDocument, index: number) {
  return document.characterStyles.find((range) => index >= range.start && index < range.end)?.style ?? {};
}

export function getTextParagraphStyle(document: TextDocument, index: number) {
  return document.paragraphStyles.find((range) => index >= range.start && index < range.end);
}

/** Immutable range replacement used by expression/UI helpers. */
export function applyTextCharacterStyle(
  document: TextDocument,
  start: number,
  end: number,
  style: TextStyleRange['style']
): TextDocument {
  const next = cloneTextDocument(document);
  const from = Math.max(0, Math.min(next.text.length, Math.floor(start)));
  const to = Math.max(from, Math.min(next.text.length, Math.floor(end)));
  if (to <= from) return next;
  next.characterStyles = next.characterStyles.filter((range) => range.end <= from || range.start >= to);
  next.characterStyles.push({ start: from, end: to, style: { ...style } });
  next.characterStyles.sort((a, b) => a.start - b.start);
  return next;
}

export function applyTextParagraphStyle(
  document: TextDocument,
  start: number,
  end: number,
  style: Omit<TextParagraphStyle, 'start' | 'end'>
): TextDocument {
  const next = cloneTextDocument(document);
  const from = Math.max(0, Math.min(next.text.length, Math.floor(start)));
  const to = Math.max(from, Math.min(next.text.length, Math.floor(end)));
  if (to <= from) return next;
  next.paragraphStyles = next.paragraphStyles.filter((range) => range.end <= from || range.start >= to);
  next.paragraphStyles.push({ start: from, end: to, ...style });
  next.paragraphStyles.sort((a, b) => a.start - b.start);
  return next;
}

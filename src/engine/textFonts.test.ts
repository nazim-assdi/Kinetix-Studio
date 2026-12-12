import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCanvasFontShorthand } from './textFonts';

test('canvas font shorthand preserves a Bengali family name containing spaces', () => {
  assert.equal(
    buildCanvasFontShorthand('Noto Sans Bengali', 700, 48),
    '700 48px "Noto Sans Bengali", sans-serif',
  );
});

test('canvas font shorthand preserves italic style and supported weight bounds', () => {
  assert.equal(
    buildCanvasFontShorthand('Kalpurush', 950, 32, 'italic'),
    'italic 900 32px "Kalpurush", sans-serif',
  );
});

test('canvas font shorthand safely quotes family names with CSS punctuation', () => {
  assert.equal(
    buildCanvasFontShorthand('Studio "Bangla" Font', 400, 22),
    '400 22px "Studio \\"Bangla\\" Font", sans-serif',
  );
});

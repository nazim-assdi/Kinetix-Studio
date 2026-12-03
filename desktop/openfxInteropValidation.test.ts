import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseNativeSharedTextureHandle } from './openfxInteropValidation';

test('accepts a positive decimal NT handle', () => {
  assert.equal(parseNativeSharedTextureHandle('18446744073709551614'), 18446744073709551614n);
});

test('rejects a mistakenly escaped decimal pattern and non-decimal input', () => {
  assert.throws(() => parseNativeSharedTextureHandle('\\\\d123'));
  assert.throws(() => parseNativeSharedTextureHandle('0x1234'));
  assert.throws(() => parseNativeSharedTextureHandle(''));
});

test('rejects zero and values outside the unsigned 64-bit handle range', () => {
  assert.throws(() => parseNativeSharedTextureHandle('0'));
  assert.throws(() => parseNativeSharedTextureHandle('18446744073709551616'));
});

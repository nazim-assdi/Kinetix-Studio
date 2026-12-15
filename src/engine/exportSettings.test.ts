import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EXPORT_QUALITY_OPTIONS,
  HDR10_COMPATIBLE_EXPORT_FORMATS,
  SUPPORTED_EXPORT_FRAME_RATES,
  isHdr10ExportCompatible,
  isSupportedExportFrameRate,
} from './exportSettings';

test('H.264 quality choices map to supported native encoder profiles', () => {
  assert.deepEqual(EXPORT_QUALITY_OPTIONS.map((option) => option.id), ['fast', 'balanced', 'master', 'compact', 'max']);
});
test('HDR10 is restricted to native 10-bit capable master formats', () => {
  for (const format of HDR10_COMPATIBLE_EXPORT_FORMATS) assert.equal(isHdr10ExportCompatible(format), true);
  for (const format of ['h264', 'prores422', 'dnxhrhq', 'ffv1']) assert.equal(isHdr10ExportCompatible(format), false);
});
test('UI frame-rate choices match the native renderer schedule', () => {
  for (const fps of [24, 25, 30, 50, 60]) assert.equal(isSupportedExportFrameRate(fps), true);
  for (const fps of [23, 29, 48, 59, 120]) assert.equal(isSupportedExportFrameRate(fps), false);
  assert.deepEqual(SUPPORTED_EXPORT_FRAME_RATES, [24, 25, 30, 50, 60]);
});

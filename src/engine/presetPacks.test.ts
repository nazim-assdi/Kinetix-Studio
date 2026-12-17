import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createKinetixPresetPack,
  parseKinetixPresetPack,
  readInstalledKinetixPresetPacks,
} from './presetPacks';
import type { MotionPresetItem } from '../types/editor';

const preset: MotionPresetItem = {
  id: 'bounce-left',
  name: 'Bounce Left',
  vendor: 'FX',
  category: 'Animation',
  description: 'A reusable entrance animation.',
  accentColor: '#38BDF8',
  basePresetId: 'elastic_pop_in',
  motionVariant: { direction: 'left', duration: 0.75, intensity: 1.2, easing: 'overshoot' },
};

test('Kinetix preset pack round-trip keeps safe preset data and prefixes preset IDs', () => {
  const document = createKinetixPresetPack('Creator Starter Pack', [preset]);
  const parsed = parseKinetixPresetPack(JSON.stringify(document));
  assert.equal(parsed.pack.id, 'creator-starter-pack');
  assert.equal(parsed.presets.length, 1);
  assert.equal(parsed.presets[0].name, 'Bounce Left');
  assert.match(parsed.presets[0].id, /^custom_creator-starter-pack_/);
  assert.equal(parsed.presets[0].motionVariant?.easing, 'overshoot');
});

test('pack parser rejects unknown formats, unsupported versions and empty packs', () => {
  assert.throws(() => parseKinetixPresetPack({ format: 'adobe-motion-bro', version: 1, pack: { name: 'x' }, presets: [preset] }), /not a Kinetix preset pack/i);
  assert.throws(() => parseKinetixPresetPack({ format: 'kinetix-preset-pack', version: 99, pack: { name: 'x' }, presets: [preset] }), /version/i);
  assert.throws(() => parseKinetixPresetPack({ format: 'kinetix-preset-pack', version: 1, pack: { name: 'x' }, presets: [] }), /between 1 and 500/i);
});

test('pack parser rejects invalid categories and sanitizes unsupported code-like fields', () => {
  assert.throws(() => createKinetixPresetPack('Bad Pack', [{ ...preset, category: 'Unknown' as MotionPresetItem['category'] }]), /unsupported preset category/i);
  const source = {
    format: 'kinetix-preset-pack', version: 1, pack: { id: 'safe', name: 'Safe Pack' },
    presets: [{ ...preset, script: 'alert(1)', effectType: 'plugin:remote-code', motionVariant: { direction: 'north', easing: 'run' } }],
  };
  const parsed = parseKinetixPresetPack(source);
  assert.equal('script' in parsed.presets[0], false);
  assert.equal(parsed.presets[0].effectType, undefined);
  assert.equal(parsed.presets[0].motionVariant?.direction, undefined);
  assert.equal(parsed.presets[0].motionVariant?.easing, undefined);
});

test('installed packs ignore damaged storage entries and preserve disabled state', () => {
  const document = createKinetixPresetPack('Installed Pack', [preset]);
  const installed = readInstalledKinetixPresetPacks(JSON.stringify([
    { ...document.pack, presets: document.presets, enabled: false },
    { id: 'bad', name: 'Broken', presets: 'not-an-array' },
  ]));
  assert.equal(installed.length, 1);
  assert.equal(installed[0].enabled, false);
  assert.equal(installed[0].presets[0].name, 'Bounce Left');
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCatalogPreviewClips } from './catalogPreview';
import type { MotionPresetItem } from '../types/editor';

function preset(patch: Partial<MotionPresetItem>): MotionPresetItem {
  return {
    id: 'test-preset',
    name: 'Test Preset',
    vendor: 'FX',
    category: 'Graphics',
    description: 'Preview test',
    accentColor: '#60A5FA',
    ...patch,
  };
}

test('N Motion builds deterministic preview clips for editable multi-layer title kits', () => {
  const item = preset({
    assetTemplates: [
      { kind: 'text', duration: 4, offset: { x: -120 }, defaultText: { text: 'TITLE', fontSize: 56, color: '#FFFFFF', fontWeight: 700, letterSpacing: 2, align: 'center' } },
      { kind: 'shape', duration: 4, offset: { y: 120 }, defaultShape: { shapeType: 'rect', width: 500, height: 90, fillColor: '#172A44', strokeColor: '#60A5FA', strokeWidth: 2, cornerRadius: 12, sides: 4 } },
    ],
  });
  const clips = createCatalogPreviewClips(item, { trackId: 'video-1', start: 3.25 });
  assert.equal(clips.length, 2);
  assert.equal(clips[0].kind, 'text');
  assert.equal(clips[0].textProps?.text, 'TITLE');
  assert.equal(clips[0].start, 3.25);
  assert.equal(clips[0].transform.x, -120);
  assert.equal(clips[1].kind, 'shape');
  assert.equal(clips[1].transform.y, 120);
  assert.equal(new Set(clips.map((clip) => clip.id)).size, clips.length);
});

test('N Motion provides a standalone text demo for animation presets without a selected layer', () => {
  const clips = createCatalogPreviewClips(
    preset({ id: 'rubber_pop', category: 'Animation' }),
    { trackId: 'video-1', start: 1.5, includeGenericDemo: true },
  );
  assert.equal(clips.length, 1);
  assert.equal(clips[0].kind, 'text');
  assert.equal(clips[0].textProps?.text, 'N MOTION');
  assert.equal(clips[0].start, 1.5);
});

test('N Motion provides a standalone FX demo for native effect presets', () => {
  const clips = createCatalogPreviewClips(
    preset({ id: 'glow-demo', category: 'Effects', effectType: 'glow' }),
    { trackId: 'video-1', start: 0, includeGenericDemo: true },
  );
  assert.equal(clips.length, 1);
  assert.equal(clips[0].textProps?.text, 'N MOTION FX');
  assert.equal(clips[0].effects[0]?.type, 'glow');
});

test('N Motion creates a 3D dolly camera preview with real camera settings and animation', () => {
  const clips = createCatalogPreviewClips(preset({ id: 'camera_3d_push', category: '3D Rig' }), { trackId: 'video-1', start: 1 });
  assert.equal(clips.length, 1);
  assert.equal(clips[0].kind, 'camera');
  assert.equal(clips[0].is3D, true);
  assert.equal(clips[0].cameraProps?.focalLength, 35);
  assert.deepEqual(clips[0].keyframes.z?.map((point) => point.value), [-120, 90]);
});

test('N Motion previews a three-point lighting rig as three distinct editable light layers', () => {
  const clips = createCatalogPreviewClips(preset({ id: 'three_point_light', category: '3D Rig' }), { trackId: 'video-1', start: 0 });
  assert.equal(clips.length, 3);
  assert.ok(clips.every((clip) => clip.kind === 'light' && clip.is3D && Boolean(clip.lightProps)));
  assert.equal(new Set(clips.map((clip) => clip.lightProps?.color)).size, 3);
  assert.equal(new Set(clips.map((clip) => clip.id)).size, 3);
});

test('N Motion creates editable visual previews for icon and PNG asset presets', () => {
  const icon = createCatalogPreviewClips(preset({ id: 'icon-preview', iconPresetId: 'iconset_0001' }), { trackId: 'video-1', start: 0 });
  const artwork = createCatalogPreviewClips(preset({ id: 'png-preview', pngAssetPresetId: 'pngasset_0001' }), { trackId: 'video-1', start: 0 });
  assert.equal(icon[0]?.kind, 'image');
  assert.equal(icon[0]?.graphicAssetKind, 'icon');
  assert.ok(icon[0]?.src?.startsWith('data:image/svg+xml'));
  assert.equal(artwork[0]?.graphicAssetKind, 'png');
  assert.ok(artwork[0]?.src?.startsWith('data:image/svg+xml'));
});

test('N Motion has preview artwork for standalone title and HUD presets', () => {
  const title = createCatalogPreviewClips(preset({ id: 'cyber_neon_title' }), { trackId: 'video-1', start: 2 });
  const hud = createCatalogPreviewClips(preset({ id: 'hud_callout_pack' }), { trackId: 'video-1', start: 2 });
  const lowerThird = createCatalogPreviewClips(preset({ id: 'lower_third_pack' }), { trackId: 'video-1', start: 2 });
  assert.equal(title[0]?.textProps?.text, 'KINETIX');
  assert.equal(hud[0]?.shapeProps?.strokeColor, '#14B8A6');
  assert.equal(lowerThird[0]?.textProps?.text, 'CREATIVE DIRECTOR · REEL');
});

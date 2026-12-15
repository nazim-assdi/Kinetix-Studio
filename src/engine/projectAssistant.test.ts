import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeKinetixProject } from './projectAssistant';
import type { ProjectAsset, TimelineClip, TimelineTrack } from '../types/editor';

const makeAsset = (patch: Partial<ProjectAsset> = {}): ProjectAsset => ({
  id: 'asset-1', name: 'Source.mp4', kind: 'video', duration: 20,
  src: 'blob:source', width: 3840, height: 2160, fileSizeBytes: 140 * 1024 * 1024, ...patch,
});
const makeClip = (patch: Partial<TimelineClip> = {}): TimelineClip => ({
  id: 'clip-1', assetId: 'asset-1', trackId: 'v1', name: 'Source.mp4', kind: 'video',
  start: 0, duration: 5, sourceIn: 0, is3D: false, blendMode: 'normal',
  transform: {} as TimelineClip['transform'], keyframes: {} as TimelineClip['keyframes'],
  effects: [], volume: 100, fadeIn: 0, fadeOut: 0, colorLabel: '', ...patch,
});
const makeTrack = (patch: Partial<TimelineTrack> = {}): TimelineTrack => ({
  id: 'v1', name: 'V1', kind: 'video', muted: false, solo: false, locked: false, visible: true, height: 72, ...patch,
});
const analyze = (assets: ProjectAsset[], clips: TimelineClip[], tracks: TimelineTrack[]) =>
  analyzeKinetixProject({ assets, clips, tracks, fps: 30, sequenceWidth: 1920, sequenceHeight: 1080 });

test('finds unused source media and proxy opportunities', () => {
  const result = analyze([
    makeAsset(),
    makeAsset({ id: 'unused', kind: 'image', name: 'Unused.png', width: 800, height: 600, fileSizeBytes: 1000 }),
  ], [makeClip()], [makeTrack()]);
  assert.equal(result.unusedAssets.length, 1);
  assert.equal(result.unusedAssets[0].id, 'unused');
  assert.equal(result.proxyCandidates.length, 1);
  assert.ok(result.findings.some((item) => item.id === 'unused-media'));
  assert.ok(result.findings.some((item) => item.id === 'proxy-opportunity'));
});
test('detects meaningful gaps only on the same video track', () => {
  const result = analyze([makeAsset()], [
    makeClip({ id: 'a', duration: 5 }),
    makeClip({ id: 'b', start: 9 }),
    makeClip({ id: 'c', trackId: 'v2', start: 20 }),
  ], [makeTrack(), makeTrack({ id: 'v2', name: 'V2' })]);
  assert.equal(result.gapCount, 1);
  assert.equal(result.largestGap, 4);
});
test('counts caption cues and muted active audio tracks', () => {
  const caption = makeClip({ id: 'caption', kind: 'caption', captionProps: {
    cues: [{ id: 'cue', start: 0, end: 2, text: 'Hello' }], fontSize: 30, color: '#fff',
    highlightColor: '#0af', bgColor: 'transparent', position: 'bottom',
  } });
  const audio = makeClip({ id: 'audio', kind: 'audio', trackId: 'a1' });
  const result = analyze([makeAsset({ proxyId: 'proxy' })], [makeClip(), caption, audio],
    [makeTrack(), makeTrack({ id: 'a1', kind: 'audio', muted: true })]);
  assert.equal(result.captionCueCount, 1);
  assert.ok(result.findings.some((item) => item.id === 'muted-audio'));
  assert.ok(!result.findings.some((item) => item.id === 'captions'));
});
test('keeps an empty project informational rather than marking it broken', () => {
  const result = analyze([], [], []);
  assert.ok(result.findings.some((item) => item.id === 'empty-timeline'));
  assert.ok(!result.findings.some((item) => item.severity === 'warning'));
});

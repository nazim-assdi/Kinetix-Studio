import test from 'node:test';
import assert from 'node:assert/strict';
import type { ProjectAsset } from '../types/editor';
import { getVideoPosterSize, shouldAutoGenerateProxy } from './automation';

function video(patch: Partial<ProjectAsset> = {}): ProjectAsset {
  return {
    id: 'video-1',
    name: 'Footage.mp4',
    kind: 'video',
    src: 'blob:footage',
    sourcePath: 'C:\\Media\\Footage.mp4',
    duration: 60,
    width: 1920,
    height: 1080,
    fileSizeBytes: 12 * 1024 * 1024,
    ...patch,
  };
}

test('auto proxy is queued for high-resolution desktop source video', () => {
  assert.equal(shouldAutoGenerateProxy(video()), true);
});

test('auto proxy is queued for a large lower-resolution source', () => {
  assert.equal(shouldAutoGenerateProxy(video({
    width: 1280,
    height: 720,
    fileSizeBytes: 100 * 1024 * 1024,
  })), true);
});

test('auto proxy skips small proxy-ready and browser-only footage', () => {
  assert.equal(shouldAutoGenerateProxy(video({ width: 1280, height: 720 })), false);
  assert.equal(shouldAutoGenerateProxy(video({ proxyId: 'proxy', proxySrc: 'http://localhost/proxy.mp4' })), false);
  assert.equal(shouldAutoGenerateProxy(video({ sourcePath: undefined })), false);
});

test('auto proxy skips unsupported duration and non-video assets', () => {
  assert.equal(shouldAutoGenerateProxy(video({ duration: 4 * 60 * 60 + 1 })), false);
  assert.equal(shouldAutoGenerateProxy(video({ kind: 'audio' })), false);
});

test('poster dimensions preserve aspect ratio and remain bounded/even', () => {
  assert.deepEqual(getVideoPosterSize(3840, 2160), { width: 320, height: 180 });
  assert.deepEqual(getVideoPosterSize(640, 480), { width: 320, height: 240 });
});

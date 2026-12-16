import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildNativeDecoderArgs,
  normalizeNativeDecoderRequest,
  parseRawVideoDimensions,
} from './nativeFrameDecoder';

const baseRequest = normalizeNativeDecoderRequest({
  key: 'clip-1',
  sourcePath: process.platform === 'win32' ? 'C:\\Media\\sample.mp4' : '/media/sample.mp4',
  sourceTime: 12.5,
  fps: 30,
  playbackRate: 1,
  direction: 1,
  playing: true,
  maxWidth: 1280,
  maxHeight: 720,
})!;

test('native decoder reads dimensions from the last RGBA raw-video stream', () => {
  const log = [
    'Input #0, mov,mp4,m4a,3gp,3g2,mj2, from sample.mp4:',
    '  Stream #0:0: Video: h264, yuv420p, 3840x2160, 30 fps',
    "Output #0, rawvideo, to 'pipe:1':",
    '  Stream #0:0: Video: rawvideo (RGBA / 0x41424752), rgba, 1280x720, 30 fps',
  ].join('\n');
  assert.deepEqual(parseRawVideoDimensions(log), { width: 1280, height: 720 });
});

test('native decoder rejects missing, invalid and excessive raw frame dimensions', () => {
  assert.equal(parseRawVideoDimensions('no output stream'), null);
  assert.equal(parseRawVideoDimensions('Video: rawvideo, rgba, 1x720'), null);
  assert.equal(parseRawVideoDimensions('Video: rawvideo, rgba, 7680x4320'), null);
});

test('native decoder requests a single frame for paused seeks', () => {
  const args = buildNativeDecoderArgs({ ...baseRequest, playing: false });
  assert.ok(args.includes('-frames:v'));
  assert.ok(args.includes('1'));
  assert.ok(!args.includes('-readrate'));
});

test('forward playback uses bounded output scale and rate-matched decoding', () => {
  const args = buildNativeDecoderArgs(baseRequest);
  assert.ok(args.includes('-readrate'));
  assert.ok(args.includes('1.000'));
  const filter = args[args.indexOf('-vf') + 1];
  assert.match(filter, /fps=fps=30/);
  assert.match(filter, /min\(1280,iw\)/);
  assert.match(filter, /min\(720,ih\)/);
  assert.match(filter, /format=rgba/);
  assert.ok(args.includes('pipe:1'));
});

test('reverse playback decodes a bounded source interval and reverses frame order', () => {
  const args = buildNativeDecoderArgs({ ...baseRequest, direction: -1 }, { start: 12, duration: 0.5 });
  assert.ok(args.includes('-ss'));
  assert.ok(args.includes('12.000000'));
  assert.ok(args.includes('-t'));
  assert.ok(args.includes('0.500000'));
  assert.match(args[args.indexOf('-vf') + 1], /reverse$/);
  assert.ok(!args.includes('-readrate'));
});

test('native decoder honours preview-scaled output bounds', () => {
  const request = normalizeNativeDecoderRequest({ ...baseRequest, maxWidth: 640, maxHeight: 360 })!;
  const args = buildNativeDecoderArgs(request);
  const filter = args[args.indexOf('-vf') + 1];
  assert.match(filter, /min\(640,iw\)/);
  assert.match(filter, /min\(360,ih\)/);
});

test('native decoder places hardware acceleration input flags before the source', () => {
  const args = buildNativeDecoderArgs(baseRequest, undefined, ['-hwaccel', 'd3d11va']);
  assert.ok(args.indexOf('-hwaccel') < args.indexOf('-i'));
  assert.ok(args.includes('d3d11va'));
});

test('native decoder validates source paths, source time, frame rate and direction', () => {
  assert.equal(normalizeNativeDecoderRequest({ ...baseRequest, sourcePath: 'relative.mp4' }), null);
  assert.equal(normalizeNativeDecoderRequest({ ...baseRequest, sourceTime: -1 }), null);
  assert.equal(normalizeNativeDecoderRequest({ ...baseRequest, fps: 0 }), null);
  assert.equal(normalizeNativeDecoderRequest({ ...baseRequest, direction: 0 as 1 }), null);
  assert.equal(normalizeNativeDecoderRequest({ ...baseRequest, maxWidth: 1281 }), null);
  assert.equal(normalizeNativeDecoderRequest({ ...baseRequest, maxHeight: 0 }), null);
});

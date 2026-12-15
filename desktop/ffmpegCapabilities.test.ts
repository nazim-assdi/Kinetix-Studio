import test from 'node:test';
import assert from 'node:assert/strict';
import { buildH264EncoderArgs, buildHardwareDecodeInputArgs, parseFfmpegEncoderNames, parseFfmpegHardwareAccelerations, selectHardwareH264Encoder, summarizeFfmpegCapabilities } from './ffmpegCapabilities';
const sampleEncoders = `
 V..... libx264              libx264 H.264 / AVC / MPEG-4 AVC / MPEG-4 part 10
 V....D h264_nvenc           NVIDIA NVENC H.264 encoder
 V....D h264_amf             AMD AMF H.264 Encoder
 A..... aac                  AAC (Advanced Audio Coding)
`;
test('FFmpeg encoder discovery parses video and audio encoders', () => { assert.deepEqual(parseFfmpegEncoderNames(sampleEncoders), ['libx264', 'h264_nvenc', 'h264_amf', 'aac']); });
test('FFmpeg hardware acceleration discovery ignores headings and unknown lines', () => { assert.deepEqual(parseFfmpegHardwareAccelerations('Hardware acceleration methods:\nd3d11va\ncuda\nvaapi\nunknown-method\n'), ['d3d11va', 'cuda', 'vaapi']); });
test('hardware H.264 encoder selection only uses advertised encoders', () => { assert.equal(selectHardwareH264Encoder(['libx264', 'h264_amf'], 'win32'), 'h264_amf'); assert.equal(selectHardwareH264Encoder(['libx264'], 'win32'), null); assert.equal(selectHardwareH264Encoder(['h264_nvenc'], 'linux'), 'h264_nvenc'); assert.equal(selectHardwareH264Encoder(['h264_amf'], 'darwin'), null); });
test('hardware decoder arguments are platform-aware', () => { assert.deepEqual(buildHardwareDecodeInputArgs(['cuda', 'd3d11va'], 'win32'), ['-hwaccel', 'd3d11va']); assert.deepEqual(buildHardwareDecodeInputArgs(['d3d11va', 'vaapi'], 'linux'), ['-hwaccel', 'vaapi']); assert.deepEqual(buildHardwareDecodeInputArgs(['videotoolbox'], 'darwin'), ['-hwaccel', 'videotoolbox']); assert.deepEqual(buildHardwareDecodeInputArgs([], 'win32'), []); });
test('hardware H.264 profiles retain encoder-specific quality and pixel formats', () => { const nvenc = buildH264EncoderArgs('h264_nvenc', 'master', 30); const amf = buildH264EncoderArgs('h264_amf', 'balanced', 25); const qsv = buildH264EncoderArgs('h264_qsv', 'fast', 50); assert.ok(nvenc.includes('-cq') && nvenc.includes('16') && nvenc.includes('yuv420p')); assert.ok(amf.includes('-rc') && amf.includes('cqp') && amf.includes('nv12')); assert.ok(qsv.includes('-global_quality') && qsv.includes('nv12')); assert.ok(nvenc.includes('60') && amf.includes('50') && qsv.includes('100')); });
test('runtime capability summary combines FFmpeg build reports', () => { const result = summarizeFfmpegCapabilities('ffmpeg version 8.1 Copyright (c) FFmpeg developers\n', 'Hardware acceleration methods:\nd3d11va\n', sampleEncoders); assert.match(result.version, /8\.1/); assert.deepEqual(result.hardwareAccelerationMethods, ['d3d11va']); assert.ok(result.encoders.includes('h264_amf')); });
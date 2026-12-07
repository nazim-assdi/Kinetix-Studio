import assert from 'node:assert/strict';
import test from 'node:test';
import { isAllowedOfflineCoreRequest } from '../../desktop/offlineNetworkPolicy';

test('offline core allows local assets and the loopback desktop bridge', () => {
  const allowed = [
    'file:///C:/Kinetix/Media/shot.mov',
    'blob:http://127.0.0.1:49327/asset-id',
    'data:image/png;base64,AAAA',
    'http://127.0.0.1:49327/api/rendered/render-id',
    'http://localhost:49327/',
    'http://editor.localhost:49327/',
    'http://127.12.34.56:9000/proxy',
    'ws://[::1]:49327/devtools',
  ];

  for (const url of allowed) {
    assert.equal(isAllowedOfflineCoreRequest(url), true, `expected local URL to be allowed: ${url}`);
  }
});

test('offline core blocks public and LAN network resources', () => {
  const blocked = [
    'https://fonts.googleapis.com/css?family=Inter',
    'https://generativelanguage.googleapis.com/v1beta/models',
    'https://example.com/video.mp4',
    'wss://example.com/socket',
    'http://192.168.1.10:8080/media',
    'http://10.0.0.2:3000/api',
    'https://127.0.0.1.example.com/looks-local',
    'not-a-url',
  ];

  for (const url of blocked) {
    assert.equal(isAllowedOfflineCoreRequest(url), false, `expected remote URL to be blocked: ${url}`);
  }
});

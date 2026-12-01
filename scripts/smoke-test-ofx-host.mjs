import { spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';

const helperPath = path.resolve(process.argv[2] ?? '');
if (!process.argv[2]) throw new Error('Pass the built native OFX helper path.');

const child = spawn(helperPath, [], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
let buffer = '';
let stderr = '';
child.stderr.on('data', (chunk) => { stderr = (stderr + String(chunk)).slice(-4000); });

function request(id, method) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('Native OFX smoke test timed out on ' + method));
    }, 10_000);
    const onData = (chunk) => {
      buffer += String(chunk);
      let at = buffer.indexOf('\n');
      while (at >= 0) {
        const line = buffer.slice(0, at).trim();
        buffer = buffer.slice(at + 1);
        at = buffer.indexOf('\n');
        if (!line) continue;
        let result;
        try { result = JSON.parse(line); } catch { continue; }
        if (result.id !== id) continue;
        cleanup();
        if (!result.ok) reject(new Error(result.error?.message ?? 'Native OFX helper returned an error'));
        else resolve(result.result);
        return;
      }
    };
    const onError = (error) => { cleanup(); reject(error); };
    const onClose = (code) => { cleanup(); reject(new Error('Native OFX helper exited unexpectedly (' + code + '): ' + stderr)); };
    function cleanup() {
      clearTimeout(timer);
      child.stdout.off('data', onData);
      child.off('error', onError);
      child.off('close', onClose);
    }
    child.stdout.on('data', onData);
    child.once('error', onError);
    child.once('close', onClose);
    child.stdin.write(JSON.stringify({ id, method }) + '\n');
  });
}

try {
  const handshake = await request('ci-handshake', 'host.handshake');
  if (handshake.protocolVersion !== 1 || handshake.hostName !== 'Kinetix OFX Host') {
    throw new Error('The native OFX helper returned an incompatible handshake.');
  }
  if (!Array.isArray(handshake.openFxApiVersions) || !handshake.openFxApiVersions.includes('1.5')) {
    throw new Error('The native OFX helper did not advertise the pinned OpenFX API generation.');
  }
  const scan = await request('ci-scan', 'plugin.scan');
  if (scan.discoveryOnly !== true || !Array.isArray(scan.plugins)) {
    throw new Error('The native OFX helper did not return a valid plug-in discovery result.');
  }
  const exited = once(child, 'close');
  const shutdown = await request('ci-shutdown', 'host.shutdown');
  if (shutdown.shutdown !== true) throw new Error('The native OFX helper did not acknowledge shutdown.');
  await Promise.race([exited, new Promise((_, reject) => setTimeout(() => reject(new Error('Native OFX helper did not exit after shutdown.')), 3000))]);
  process.stdout.write('Native OpenFX helper smoke test passed: handshake, SDK plugin-cache scan, protocol and shutdown.\n');
} catch (error) {
  child.kill();
  throw error;
}

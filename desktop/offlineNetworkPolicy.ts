/**
 * Keep editor traffic local by default. The only external renderer requests
 * permitted are HTTPS model files from Hugging Face, fetched on-demand when
 * the user invokes an on-device AI feature. Model inference itself is local.
 */
const LOCAL_ASSET_PROTOCOLS = new Set(['file:', 'blob:', 'data:']);
const NETWORK_PROTOCOLS = new Set(['http:', 'https:', 'ws:', 'wss:']);
const LOCAL_AI_MODEL_HOSTS = new Set([
  'huggingface.co',
  'hf.co',
  'cdn-lfs.huggingface.co',
  'cdn-lfs-us-1.huggingface.co',
  'cdn-lfs-eu-1.huggingface.co',
  'cdn-lfs-ap-1.huggingface.co',
  'cdn-lfs.hf.co',
  'cas-bridge.xethub.hf.co',
  'cas-server.xethub.hf.co',
]);

function isLoopbackHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[/, '').replace(/\]$/, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host === '::1') return true;

  const parts = host.split('.');
  if (parts.length !== 4) return false;
  const octets = parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : Number.NaN));
  return octets.every((part) => Number.isInteger(part) && part >= 0 && part <= 255) &&
    octets[0] === 127;
}

/**
 * Returns true for app-local media and the loopback-only desktop bridge.
 * Invalid URLs and all non-local network hosts are denied.
 */
export function isAllowedOfflineCoreRequest(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }

  if (LOCAL_ASSET_PROTOCOLS.has(parsed.protocol)) return true;
  if (!NETWORK_PROTOCOLS.has(parsed.protocol)) return false;
  if (isLoopbackHostname(parsed.hostname)) return true;

  // Download only signed HTTPS model assets from known Hugging Face hosts.
  // All other public internet and LAN requests remain blocked.
  return parsed.protocol === 'https:' && LOCAL_AI_MODEL_HOSTS.has(parsed.hostname.toLowerCase());
}

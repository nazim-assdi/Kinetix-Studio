/**
 * Allow only local assets and loopback bridge requests in the editor renderer.
 * This is deliberately a renderer policy: optional AI requests are dispatched
 * by the local Node server only after the user invokes an AI feature.
 */
const LOCAL_ASSET_PROTOCOLS = new Set(['file:', 'blob:', 'data:']);
const NETWORK_PROTOCOLS = new Set(['http:', 'https:', 'ws:', 'wss:']);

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
  return isLoopbackHostname(parsed.hostname);
}

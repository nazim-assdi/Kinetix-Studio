import type { ProjectAsset } from '../types/editor';

export const AUTO_PROXY_MAX_HEIGHT = 540;
export const AUTO_PROXY_MIN_SOURCE_HEIGHT = 720;
export const AUTO_PROXY_MIN_SOURCE_WIDTH = 1280;
export const AUTO_PROXY_MIN_FILE_BYTES = 80 * 1024 * 1024;
export const AUTO_PROXY_MAX_DURATION_SECONDS = 4 * 60 * 60;

/** Queue only source videos for which a 540p preview proxy can materially help. */
export function shouldAutoGenerateProxy(asset: ProjectAsset): boolean {
  if (
    asset.kind !== 'video' ||
    !asset.sourcePath?.trim() ||
    asset.proxySrc ||
    asset.proxyId ||
    !Number.isFinite(asset.duration) ||
    asset.duration <= 0 ||
    asset.duration > AUTO_PROXY_MAX_DURATION_SECONDS
  ) {
    return false;
  }

  const highResolution =
    (asset.height ?? 0) > AUTO_PROXY_MIN_SOURCE_HEIGHT ||
    (asset.width ?? 0) > AUTO_PROXY_MIN_SOURCE_WIDTH;
  const largeSource = (asset.fileSizeBytes ?? 0) >= AUTO_PROXY_MIN_FILE_BYTES;
  return highResolution || largeSource;
}

/** A bounded, even-dimension poster size for lightweight Project Bin thumbnails. */
export function getVideoPosterSize(width: number, height: number, maxWidth = 320, maxHeight = 180): { width: number; height: number } {
  const sourceWidth = Number.isFinite(width) && width > 0 ? width : 16;
  const sourceHeight = Number.isFinite(height) && height > 0 ? height : 9;
  const scale = Math.min(1, maxWidth / sourceWidth, maxHeight / sourceHeight);
  return {
    width: Math.max(2, Math.floor(sourceWidth * scale / 2) * 2),
    height: Math.max(2, Math.floor(sourceHeight * scale / 2) * 2),
  };
}

import type { TimelineClip } from '../types/editor';

export type LayerSwitch = 'enabled' | 'locked' | 'solo' | 'is3D' | 'motionBlur';

export function isLayerEnabled(clip: TimelineClip): boolean {
  return clip.enabled !== false;
}

export function isLayerLocked(clip: TimelineClip): boolean {
  return clip.locked === true;
}

function isSoloContentLayer(clip: TimelineClip): boolean {
  return !['camera', 'light', 'null'].includes(clip.kind);
}

function hasSoloContentLayer(clips: TimelineClip[]): boolean {
  return clips.some((clip) => isLayerEnabled(clip) && isSoloContentLayer(clip) && clip.solo);
}

export function shouldRenderVisualLayer(clip: TimelineClip, allClips: TimelineClip[]): boolean {
  if (!isLayerEnabled(clip) || ['audio', 'camera', 'light', 'null'].includes(clip.kind)) return false;
  return !hasSoloContentLayer(allClips) || Boolean(clip.solo);
}

export function shouldPlayAudioLayer(clip: TimelineClip, allClips: TimelineClip[]): boolean {
  if (!isLayerEnabled(clip) || (clip.kind !== 'audio' && clip.kind !== 'video') || (!clip.src && !clip.synthPreset)) return false;
  return !hasSoloContentLayer(allClips) || Boolean(clip.solo);
}

export function shouldUseCameraLayer(clip: TimelineClip, allClips: TimelineClip[]): boolean {
  if (!isLayerEnabled(clip) || clip.kind !== 'camera') return false;
  const hasSoloCamera = allClips.some((item) => isLayerEnabled(item) && item.kind === 'camera' && item.solo);
  return !hasSoloCamera || Boolean(clip.solo);
}

export function shouldUseLightLayer(clip: TimelineClip, allClips: TimelineClip[]): boolean {
  if (!isLayerEnabled(clip) || clip.kind !== 'light') return false;
  const hasSoloLight = allClips.some((item) => isLayerEnabled(item) && item.kind === 'light' && item.solo);
  return !hasSoloLight || Boolean(clip.solo);
}

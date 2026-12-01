import type { TimelineClip, TimelineTrack } from '../types/editor';

export type SimpleImageGpuPreviewEligibility =
  | { supported: true; clip: TimelineClip }
  | { supported: false; reason: string };

/**
 * The first live Program Monitor GPU route is deliberately narrow: one visible,
 * paused, unmodified still-image layer in the active camera. Any extra layer,
 * animated transform, effect, mask, matte or 3D state must use the Canvas2D
 * renderer instead of being silently omitted from the preview.
 */
export function resolveSimpleImageGpuPreview(
  tracks: TimelineTrack[],
  clips: TimelineClip[],
  playheadTime: number
): SimpleImageGpuPreviewEligibility {
  const videoTracks = [...tracks].filter((track) => track.kind === 'video').reverse();
  const hasSoloVideo = videoTracks.some((track) => track.solo);
  const visibleTrackIds = new Set(
    videoTracks
      .filter((track) => track.visible && (!hasSoloVideo || track.solo))
      .map((track) => track.id)
  );
  const activeVisualClips = clips.filter((clip) =>
    visibleTrackIds.has(clip.trackId) &&
    clip.kind !== 'audio' &&
    playheadTime >= clip.start &&
    playheadTime < clip.start + clip.duration
  );

  if (activeVisualClips.length !== 1) {
    return { supported: false, reason: 'GPU preview supports one visible image layer; Canvas2D is rendering this composition.' };
  }
  const clip = activeVisualClips[0];
  if (clip.kind !== 'image' || !clip.src) {
    return { supported: false, reason: 'GPU preview currently supports still images only; Canvas2D fallback is active.' };
  }
  if (clip.is3D || clip.parentId || clip.trackMatte) {
    return { supported: false, reason: '3D, parenting and track mattes require the full renderer; Canvas2D fallback is active.' };
  }
  if (clip.blendMode !== 'normal' || clip.effects.some((effect) => effect.enabled) ||
      clip.mask?.enabled || clip.colorGrade) {
    return { supported: false, reason: 'This layer uses an effect, mask, grade or blend mode not yet ported to GPU preview; Canvas2D fallback is active.' };
  }
  const transform = clip.transform;
  if (
    Math.abs(transform.x) > 0.001 ||
    Math.abs(transform.y) > 0.001 ||
    Math.abs(transform.z) > 0.001 ||
    Math.abs(transform.scale - 100) > 0.001 ||
    Math.abs(transform.rotation) > 0.001 ||
    Math.abs(transform.rotationX) > 0.001 ||
    Math.abs(transform.rotationY) > 0.001 ||
    Math.abs(transform.opacity - 100) > 0.001 ||
    Math.abs(transform.anchorX ?? 0) > 0.001 ||
    Math.abs(transform.anchorY ?? 0) > 0.001
  ) {
    return { supported: false, reason: 'Animated or transformed layers are not yet routed through GPU preview; Canvas2D fallback is active.' };
  }
  return { supported: true, clip };
}

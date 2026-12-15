import type { ProjectAsset, TimelineClip, TimelineTrack } from '../types/editor';

export interface ProjectAssistantFinding {
  id: string;
  severity: 'warning' | 'info' | 'success';
  title: string;
  detail: string;
}
export interface ProjectAssistantReport {
  assetCount: number; videoAssets: number; audioAssets: number; imageAssets: number;
  clipCount: number; videoClips: number; audioClips: number; trackCount: number;
  activeTracks: number; emptyTracks: number; timelineDuration: number; captionCueCount: number;
  unusedAssets: ProjectAsset[]; proxyCandidates: ProjectAsset[]; gapCount: number; largestGap: number;
  findings: ProjectAssistantFinding[];
}
const SOURCE_MEDIA = new Set(['video', 'audio', 'image']);

export function analyzeKinetixProject(input: {
  assets: ProjectAsset[]; clips: TimelineClip[]; tracks: TimelineTrack[];
  fps: number; sequenceWidth: number; sequenceHeight: number;
}): ProjectAssistantReport {
  const { assets, clips, tracks } = input;
  const fps = Number.isFinite(input.fps) && input.fps > 0 ? input.fps : 30;
  const gapTolerance = Math.max(0.12, 3 / fps);
  const usedAssets = new Set(clips.map((clip) => clip.assetId));
  const unusedAssets = assets.filter((asset) => SOURCE_MEDIA.has(asset.kind) && !usedAssets.has(asset.id));
  const proxyCandidates = assets.filter((asset) => asset.kind === 'video' && !asset.proxyId && !asset.proxySrc &&
    (Math.max(asset.width ?? 0, asset.height ?? 0) >= 1920 || (asset.fileSizeBytes ?? 0) >= 80 * 1024 * 1024));
  const clipsByTrack = new Map<string, TimelineClip[]>();
  for (const clip of clips) {
    const list = clipsByTrack.get(clip.trackId) ?? [];
    list.push(clip);
    clipsByTrack.set(clip.trackId, list);
  }
  let gapCount = 0;
  let largestGap = 0;
  for (const track of tracks.filter((item) => item.kind === 'video')) {
    const visual = (clipsByTrack.get(track.id) ?? [])
      .filter((clip) => (clip.kind === 'video' || clip.kind === 'image') &&
        Number.isFinite(clip.start) && Number.isFinite(clip.duration) && clip.duration > 0)
      .sort((a, b) => a.start - b.start);
    for (let index = 1; index < visual.length; index += 1) {
      const gap = visual[index].start - (visual[index - 1].start + visual[index - 1].duration);
      if (gap > gapTolerance) { gapCount += 1; largestGap = Math.max(largestGap, gap); }
    }
  }
  const captionCueCount = clips.reduce((sum, clip) =>
    sum + (clip.kind === 'caption' ? (clip.captionProps?.cues.length ?? 0) : 0), 0);
  const activeTracks = tracks.filter((track) => (clipsByTrack.get(track.id)?.length ?? 0) > 0).length;
  const mutedAudioTracks = tracks.filter((track) =>
    track.kind === 'audio' && track.muted && (clipsByTrack.get(track.id)?.length ?? 0) > 0).length;
  const timelineDuration = clips.reduce((end, clip) => {
    const value = clip.start + clip.duration;
    return Number.isFinite(value) ? Math.max(end, value) : end;
  }, 0);
  const videoAssets = assets.filter((asset) => asset.kind === 'video').length;
  const audioAssets = assets.filter((asset) => asset.kind === 'audio').length;
  const imageAssets = assets.filter((asset) => asset.kind === 'image').length;
  const videoClips = clips.filter((clip) => clip.kind === 'video').length;
  const audioClips = clips.filter((clip) => clip.kind === 'audio').length;
  const findings: ProjectAssistantFinding[] = [];
  if (!clips.length) findings.push({
    id: 'empty-timeline', severity: 'info', title: 'Timeline is empty',
    detail: 'Import footage, then add clips to a sequence to start editing.',
  });
  if (unusedAssets.length) findings.push({
    id: 'unused-media', severity: 'info', title: `${unusedAssets.length} unused media item(s)`,
    detail: 'Imported video, audio and image assets not referenced by the timeline. Select them in the Project Bin to review.',
  });
  if (proxyCandidates.length) findings.push({
    id: 'proxy-opportunity', severity: 'warning', title: `${proxyCandidates.length} heavy video(s) without proxies`,
    detail: 'High-resolution or large footage may play more smoothly with a 540p proxy. Original media stays unchanged for final export.',
  });
  if (gapCount) findings.push({
    id: 'timeline-gaps', severity: 'info', title: `${gapCount} timeline gap(s) to review`,
    detail: `Largest detected gap between adjacent video/image clips on one video track: ${largestGap.toFixed(2)}s. A gap may be intentional; review pacing before closing it.`,
  });
  if (mutedAudioTracks) findings.push({
    id: 'muted-audio', severity: 'warning', title: `${mutedAudioTracks} active audio track(s) muted`,
    detail: 'Check whether these tracks should remain muted before export.',
  });
  if ((videoClips || audioClips) && captionCueCount === 0) findings.push({
    id: 'captions', severity: 'info', title: 'No caption cues found',
    detail: 'For dialogue-driven edits, transcribe locally or import an SRT. Transcript Paper Edit is available in Captions.',
  });
  if (!findings.length) findings.push({
    id: 'healthy', severity: 'success', title: 'No obvious project issues found',
    detail: 'Basic media, timeline and track checks look healthy. Review the sequence visually and listen before final export.',
  });
  const order = { warning: 0, info: 1, success: 2 };
  findings.sort((a, b) => order[a.severity] - order[b.severity]);
  return {
    assetCount: assets.length, videoAssets, audioAssets, imageAssets, clipCount: clips.length,
    videoClips, audioClips, trackCount: tracks.length, activeTracks,
    emptyTracks: Math.max(0, tracks.length - activeTracks), timelineDuration, captionCueCount,
    unusedAssets, proxyCandidates, gapCount, largestGap, findings,
  };
}

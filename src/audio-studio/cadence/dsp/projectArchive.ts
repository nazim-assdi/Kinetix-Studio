import JSZip from 'jszip';
import type { DawProject, RecordedTake } from '../types/daw';
import { encodeWavBuffer } from './dynamicsAndMeters';

const ARCHIVE_FILE = 'project.json';
const ARCHIVE_FORMAT = 'cadence-studio-project';
const ARCHIVE_VERSION = 1;

export interface LoadedCadenceProject {
  project: DawProject;
  sources: Record<string, AudioBuffer>;
  recordedTakes: RecordedTake[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isDawProject(value: unknown): value is DawProject {
  if (!isRecord(value)) return false;
  if (typeof value.name !== 'string' || !Array.isArray(value.tracks) || !isRecord(value.master)) {
    return false;
  }
  return value.tracks.every((track) => {
    if (!isRecord(track) || typeof track.id !== 'string' || !Array.isArray(track.clips)) {
      return false;
    }
    const audioClipsValid=track.clips.every(
      (clip) =>
        isRecord(clip) &&
        typeof clip.sourceId === 'string' &&
        typeof clip.startTimeSec === 'number' &&
        typeof clip.durationSec === 'number'
    );
    const midiClipsValid=track.midiClips===undefined||(Array.isArray(track.midiClips)&&track.midiClips.every((clip)=>
      isRecord(clip)&&typeof clip.id==='string'&&typeof clip.startBeat==='number'&&Array.isArray(clip.notes)&&
      clip.notes.every((note)=>isRecord(note)&&typeof note.pitch==='number'&&typeof note.startBeat==='number'&&typeof note.durationBeats==='number'&&typeof note.velocity==='number')
    ));
    const instrument=isRecord(track.instrument)?track.instrument:null;
    const zones=instrument?.sampleZones;
    const zonesValid=zones===undefined||(Array.isArray(zones)&&zones.every((zone)=>
      isRecord(zone)&&typeof zone.sourceId==='string'&&typeof zone.rootNote==='number'&&typeof zone.lowNote==='number'&&typeof zone.highNote==='number'
    ));
    return audioClipsValid&&midiClipsValid&&zonesValid;
  });
}

function audioEntryPath(sourceId: string): string {
  return `audio/${encodeURIComponent(sourceId)}.wav`;
}

/**
 * Creates a self-contained .cadence archive.
 * Every audio source referenced by the arrangement is embedded as 32-bit float WAV.
 */
export async function createProjectArchive(
  project: DawProject,
  sources: Record<string, AudioBuffer>,
  recordedTakes: RecordedTake[] = []
): Promise<Blob> {
  const zip = new JSZip();
  const sourceIds = [
    ...new Set(project.tracks.flatMap((track) => [
      ...track.clips.map((clip) => clip.sourceId),
      ...(track.instrument?.sampleSourceId ? [track.instrument.sampleSourceId] : []),
      ...(track.instrument?.sampleZones?.map((zone) => zone.sourceId) ?? []),
    ])),
  ];

  const missing = sourceIds.filter((sourceId) => !sources[sourceId]);
  if (missing.length > 0) {
    throw new Error(
      `Cannot save project: ${missing.length} audio source(s) are unavailable (${missing.slice(0, 3).join(', ')}).`
    );
  }

  let videoAssetEntry: string | null = null;
  let archivedProject = project;
  if (project.videoTrack?.videoUrl?.startsWith('blob:')) {
    const response = await fetch(project.videoTrack.videoUrl);
    if (!response.ok) throw new Error('Could not read the imported video for project saving.');
    const videoBlob = await response.blob();
    videoAssetEntry = 'video/source';
    zip.file(videoAssetEntry, videoBlob);
    archivedProject = {
      ...project,
      videoTrack: { ...project.videoTrack, videoUrl: null },
    };
  }

  zip.file(
    ARCHIVE_FILE,
    JSON.stringify(
      {
        format: ARCHIVE_FORMAT,
        schemaVersion: ARCHIVE_VERSION,
        project: archivedProject,
        recordedTakes,
        videoAssetEntry,
      },
      null,
      2
    )
  );

  for (const sourceId of sourceIds) {
    const buffer = sources[sourceId];
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, channel) =>
      buffer.getChannelData(channel)
    );
    const wav = encodeWavBuffer(channels, buffer.sampleRate, 32, 'none', false);
    zip.file(audioEntryPath(sourceId), wav);
  }

  return zip.generateAsync({
    type: 'blob',
    mimeType: 'application/octet-stream',
    compression: 'DEFLATE',
    compressionOptions: { level: 3 },
  });
}

/**
 * Opens a .cadence archive and decodes each embedded WAV through the supplied audio decoder.
 */
export async function loadProjectArchive(
  file: Blob,
  decodeAudio: (data: ArrayBuffer, project: DawProject) => Promise<AudioBuffer>
): Promise<LoadedCadenceProject> {
  const zip = await JSZip.loadAsync(file);
  const documentFile = zip.file(ARCHIVE_FILE);
  if (!documentFile) throw new Error('This is not a valid Cadence Studio project archive.');

  const document = JSON.parse(await documentFile.async('string')) as unknown;
  if (
    !isRecord(document) ||
    document.format !== ARCHIVE_FORMAT ||
    document.schemaVersion !== ARCHIVE_VERSION ||
    !isDawProject(document.project)
  ) {
    throw new Error('The Cadence project file is invalid or uses an unsupported version.');
  }

  let project = document.project;
  const recordedTakes = Array.isArray(document.recordedTakes)
    ? (document.recordedTakes as RecordedTake[])
    : [];
  if (typeof document.videoAssetEntry === 'string') {
    const videoEntry = zip.file(document.videoAssetEntry);
    if (!videoEntry || !project.videoTrack) {
      throw new Error('The project video asset is missing. The archive may be damaged.');
    }
    const videoBlob = await videoEntry.async('blob');
    project = {
      ...project,
      videoTrack: {
        ...project.videoTrack,
        videoUrl: URL.createObjectURL(videoBlob),
      },
    };
  }
  const sourceIds = [
    ...new Set(project.tracks.flatMap((track) => [
      ...track.clips.map((clip) => clip.sourceId),
      ...(track.instrument?.sampleSourceId ? [track.instrument.sampleSourceId] : []),
      ...(track.instrument?.sampleZones?.map((zone) => zone.sourceId) ?? []),
    ])),
  ];
  const sources: Record<string, AudioBuffer> = {};

  for (const sourceId of sourceIds) {
    const entry = zip.file(audioEntryPath(sourceId));
    if (!entry) {
      throw new Error(`Project audio is missing for source "${sourceId}". The archive may be damaged.`);
    }
    const data = await entry.async('arraybuffer');
    sources[sourceId] = await decodeAudio(data, project);
  }

  return { project, sources, recordedTakes };
}

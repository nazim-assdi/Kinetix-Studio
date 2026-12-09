import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AudioClip,
  DawProject,
  EditTool,
  GridSnap,
  MasterBusState,
  MeterSnapshot,
  RecordedTake,
  RecordingConfig,
  Track,
  TrackFxState,
  VideoHitpoint,
  WorkspaceView,
} from './types/daw';
import { formatCountInBeatLabel } from './dsp/recordingUtils';
import { createDefaultTrackFx, createInitialProject, normalizeProjectFx } from './engine/defaultPresets';
import { audioEngine } from './engine/audioEngine';
import { separateStemsMidSide } from './dsp/midSide';
import { splitClipAtTime } from './engine/timelineMath';
import { scanProjectCopyright } from './dsp/fingerprintScanner';
import { createProjectArchive, isDawProject, loadProjectArchive } from './dsp/projectArchive';
import { generateMidiToVocalGuide, generatePromptAudioBuffer } from './engine/generativeAudio';
import {
  computeClipPeakDb,
  computeNormalizeGainDb,
  reverseStereoData,
  synthesizeDrumStepBuffer,
  synthesizePolySynthBuffer,
  type DrumStepPattern,
  type SynthSequenceNote,
  type SynthWaveform,
} from './dsp/audioUtilities';
import { StudioMenuBar } from './components/StudioMenuBar';
import { TopBar } from './components/TopBar';
import { TransportBar } from './components/TransportBar';
import { TrackHeaderList } from './components/TrackHeaderList';
import { TimelineCanvas } from './components/TimelineCanvas';
import { VideoSyncLane } from './components/VideoSyncLane';
import { DspEffectsRack } from './components/DspEffectsRack';
import { MixerConsole } from './components/MixerConsole';
import { GenerativeStudio } from './components/GenerativeStudio';
import { PianoRollStudio } from './components/PianoRollStudio';
import { NativePluginHostPanel } from './components/NativePluginHostPanel';
import { createStarterMidiClip, DEFAULT_MIDI_INSTRUMENT } from './dsp/midiEngine';
import { RecordStudioPanel } from './components/RecordStudioPanel';
import { StoreAndBlueprintView } from './components/StoreAndBlueprintView';
import { ExportModal } from './components/ExportModal';

const TRACK_COLORS = ['#F59E0B', '#38BDF8', '#34D399', '#FB7185', '#A78BFA', '#2DD4BF'];

const EMPTY_METERS: MeterSnapshot = {
  masterPeakL: 0,
  masterPeakR: 0,
  masterTruePeakDb: -96,
  lufsMomentary: -70,
  lufsShortTerm: -70,
  lufsIntegrated: -70,
  phaseCorrelation: 1,
  trackPeaks: {},
  trackGainReductionDb: {},
};

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export interface CadenceAudioStudioInputSource {
  id: string;
  url: string;
  name: string;
  trackId: string;
  trackName: string;
  startTimeSec: number;
  sourceOffsetSec: number;
  durationSec: number;
  gainDb: number;
  trackVolumeDb: number;
  pan: number;
  playbackRate: number;
  trackColor?: string;
}

export interface CadenceAudioStudioStem {
  file: File;
  trackId: string;
  trackName: string;
  trackColor: string;
  durationSec: number;
}

export interface CadenceAudioStudioProps {
  initialAudioSources?: CadenceAudioStudioInputSource[];
  onClose?: () => void;
  onSendToKinetix?: (file: File) => void | Promise<void>;
  onSendStemsToKinetix?: (stems: CadenceAudioStudioStem[]) => void | Promise<void>;
}

export default function App({
  initialAudioSources = [],
  onClose,
  onSendToKinetix,
  onSendStemsToKinetix,
}: CadenceAudioStudioProps = {}) {
  const [project, setProject] = useState<DawProject>(() => {
    const initial = createInitialProject();
    return initialAudioSources.length
      ? { ...initial, name: 'Kinetix Audio Session', tracks: [] }
      : initial;
  });
  const [sources, setSources] = useState<Record<string, AudioBuffer>>(() =>
    initialAudioSources.length ? {} : audioEngine.initializeDemoBuffersOffline()
  );
  const [activeView, setActiveView] = useState<WorkspaceView>('arrange');
  const [isPlaying, setIsPlaying] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [playheadSec, setPlayheadSec] = useState(0);
  const [gridSnap, setGridSnap] = useState<GridSnap>('beat');
  const [zoomPxPerSec, setZoomPxPerSec] = useState(64);
  const [activeTool, setActiveTool] = useState<EditTool>('select');
  const [selectedTrackId, setSelectedTrackId] = useState<string>('trk-vocal');
  const [selectedClipId, setSelectedClipId] = useState<string | null>('clip-vocal-1');
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [isSendingToKinetix, setIsSendingToKinetix] = useState(false);
  const [isSendingStems, setIsSendingStems] = useState(false);
  const [meters, setMeters] = useState<MeterSnapshot>(EMPTY_METERS);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);
  const [historyPast, setHistoryPast] = useState<DawProject[]>([]);
  const [historyFuture, setHistoryFuture] = useState<DawProject[]>([]);
  const [recordingConfig, setRecordingConfig] = useState<RecordingConfig>({
    inputMode: 'microphone',
    deviceId: '',
    channelMode: 'stereo',
    inputGainDb: 0,
    hpfHz: 80,
    monitorEnabled: false,
    countInBars: 0,
    punchEnabled: false,
    punchInSec: 0,
    punchOutSec: 8,
    latencyCompMs: 12,
  });
  const [recordedTakes, setRecordedTakes] = useState<RecordedTake[]>([]);
  const [countInLabel, setCountInLabel] = useState<string | null>(null);
  const [isInputMonitoring, setIsInputMonitoring] = useState(false);

  const initialSourcesAppliedRef = useRef(false);
  const projectRef = useRef(project);
  projectRef.current = project;
  const recordingConfigRef = useRef(recordingConfig);
  recordingConfigRef.current = recordingConfig;
  const isInputMonitoringRef = useRef(isInputMonitoring);
  isInputMonitoringRef.current = isInputMonitoring;
  const countInTimerRef = useRef<number | null>(null);
  const punchStoppingRef = useRef(false);
  const lastHistoryCommitRef = useRef<number>(0);

  const commitProject = useCallback(
    (updater: (prev: DawProject) => DawProject, coalesceMs = 0) => {
      const now = performance.now();
      const shouldPush = coalesceMs === 0 || now - lastHistoryCommitRef.current > coalesceMs;
      lastHistoryCommitRef.current = now;
      setProject((prev) => {
        const next = updater(prev);
        if (next === prev) return prev;
        if (shouldPush) {
          setHistoryPast((past) => [...past.slice(-39), prev]);
          setHistoryFuture([]);
        }
        return next;
      });
    },
    []
  );

  // Keep live audio graph synced whenever mixer/FX parameters change
  useEffect(() => {
    audioEngine.syncParameters(project);
  }, [project]);

  // 60fps Transport Playhead & Metering Loop
  useEffect(() => {
    if (!isPlaying && !isRecording) {
      setMeters(EMPTY_METERS);
      return;
    }

    let rafId = 0;
    const tick = () => {
      const current = audioEngine.getCurrentTimeSec();
      const proj = projectRef.current;

      if (isRecording && recordingConfigRef.current.punchEnabled && current >= recordingConfigRef.current.punchOutSec && !punchStoppingRef.current) {
        punchStoppingRef.current = true;
        void handleToggleRecord();
      } else if (isPlaying && proj.loopEnabled && current >= proj.loopEndSec && !isRecording) {
        setPlayheadSec(proj.loopStartSec);
        void audioEngine.play(proj, proj.loopStartSec);
      } else {
        setPlayheadSec(current);
      }

      setMeters(audioEngine.sampleMeters(proj));
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, isRecording]);

  const showNotice = useCallback((msg: string) => {
    setNoticeMessage(msg);
    setTimeout(() => {
      setNoticeMessage((prev) => (prev === msg ? null : prev));
    }, 4000);
  }, []);

  // Kinetix -> Cadence handoff. Import the original media into the native
  // Cadence timeline while preserving track grouping, source trims and offsets.
  useEffect(() => {
    if (!initialAudioSources.length || initialSourcesAppliedRef.current) return;
    initialSourcesAppliedRef.current = true;
    let cancelled = false;

    const loadKinetixAudio = async () => {
      const seed = createInitialProject();
      const template = seed.tracks.find((track) => track.role === 'audio') ?? seed.tracks[0];
      if (!template) return;

      const importedTracks = new Map<string, Track>();
      const sourceByUrl = new Map<string, string>();
      const decodedSources: Record<string, AudioBuffer> = {};
      const importedClipIds: string[] = [];
      let failed = 0;

      for (let index = 0; index < initialAudioSources.length; index += 1) {
        const input = initialAudioSources[index];
        try {
          let sourceId = sourceByUrl.get(input.url);
          let buffer = sourceId ? decodedSources[sourceId] : undefined;
          if (!buffer) {
            const response = await fetch(input.url);
            if (!response.ok) throw new Error('Could not read source media.');
            const blob = await response.blob();
            const file = new File([blob], input.name, { type: blob.type || 'audio/wav' });
            buffer = await audioEngine.decodeAudioFile(file, seed);
            sourceId = `src-kinetix-${Date.now()}-${index}`;
            audioEngine.registerSourceBuffer(sourceId, buffer);
            sourceByUrl.set(input.url, sourceId);
            decodedSources[sourceId] = buffer;
          }

          const trackKey = input.trackId || input.trackName || `audio-${index}`;
          let track = importedTracks.get(trackKey);
          if (!track) {
            track = {
              ...structuredClone(template),
              id: `kinetix-${trackKey.replace(/[^a-zA-Z0-9_-]/g, '_')}`,
              kinetixSourceTrackId: input.trackId,
              name: (input.trackName || `Kinetix Audio ${importedTracks.size + 1}`).slice(0, 64),
              role: 'audio',
              color: input.trackColor || template.color,
              volumeDb: Number.isFinite(input.trackVolumeDb) ? input.trackVolumeDb : 0,
              pan: Math.max(-1, Math.min(1, input.pan || 0)),
              clips: [],
              midiClips: undefined,
              instrument: undefined,
              fx: createDefaultTrackFx('audio'),
              fxAutomation: undefined,
            };
            importedTracks.set(trackKey, track);
          }

          const sourceOffsetSec = Math.max(0, Math.min(input.sourceOffsetSec || 0, buffer.duration));
          const durationSec = Math.max(0.05, Math.min(
            input.durationSec || buffer.duration,
            buffer.duration - sourceOffsetSec
          ));
          if (sourceOffsetSec >= buffer.duration || durationSec <= 0) {
            failed += 1;
            continue;
          }

          const clipId = `clip-kinetix-${Date.now()}-${index}`;
          track.clips.push({
            id: clipId,
            sourceId: sourceId!,
            name: input.name,
            startTimeSec: Math.max(0, input.startTimeSec || 0),
            durationSec,
            sourceOffsetSec,
            fadeInSec: 0,
            fadeOutSec: 0,
            fadeInCurve: 'linear',
            fadeOutCurve: 'linear',
            gainDb: Math.max(-60, Math.min(12, input.gainDb || 0)),
            timeStretchRate: Math.max(0.5, Math.min(2, input.playbackRate || 1)),
            pitchShiftSemitones: 0,
            color: track.color,
            origin: 'import',
          });
          importedClipIds.push(clipId);
        } catch {
          failed += 1;
        }
      }

      if (cancelled) return;
      const tracks = [...importedTracks.values()];
      if (tracks.length === 0) {
        showNotice('Kinetix audio could not be loaded. Use File → Import Audio to add media manually.');
        return;
      }

      const importedEnd = tracks.reduce(
        (end, track) => Math.max(end, ...track.clips.map((clip) => clip.startTimeSec + clip.durationSec)),
        0
      );
      const nextProject: DawProject = {
        ...seed,
        name: 'Kinetix Audio Session',
        tracks,
        loopEnabled: false,
        loopStartSec: 0,
        loopEndSec: Math.max(16, importedEnd),
        videoTrack: {
          ...seed.videoTrack,
          enabled: false,
          visible: false,
          filename: '',
          videoUrl: null,
          hitpoints: [],
        },
        nodeGraph: { ...seed.nodeGraph, trackId: tracks[0].id },
      };
      audioEngine.syncParameters(nextProject);
      projectRef.current = nextProject;
      setProject(nextProject);
      setSources({ ...audioEngine.getAllSources() });
      setSelectedTrackId(tracks[0].id);
      setSelectedClipId(importedClipIds[0] ?? null);
      setPlayheadSec(0);
      showNotice(
        `Loaded ${importedClipIds.length} Kinetix audio clip(s) into Cadence Audio Studio${failed ? ` · ${failed} unavailable` : ''}.`
      );
    };

    void loadKinetixAudio().catch((error) => {
      showNotice(error instanceof Error ? error.message : 'Could not import Kinetix audio.');
    });

    return () => {
      cancelled = true;
    };
  }, [initialAudioSources, showNotice]);

  const handleUndo = useCallback(() => {
    setHistoryPast((past) => {
      if (past.length === 0) return past;
      const previous = past[past.length - 1];
      setHistoryFuture((future) => [projectRef.current, ...future.slice(0, 39)]);
      setProject(previous);
      audioEngine.syncParameters(previous);
      showNotice('Undid last studio edit.');
      return past.slice(0, -1);
    });
  }, [showNotice]);

  const handleRedo = useCallback(() => {
    setHistoryFuture((future) => {
      if (future.length === 0) return future;
      const next = future[0];
      setHistoryPast((past) => [...past.slice(-39), projectRef.current]);
      setProject(next);
      audioEngine.syncParameters(next);
      showNotice('Redid studio edit.');
      return future.slice(1);
    });
  }, [showNotice]);

  const handleTogglePlay = useCallback(async () => {
    if (isPlaying) {
      const pauseAt = audioEngine.getCurrentTimeSec();
      audioEngine.stop();
      setIsPlaying(false);
      setPlayheadSec(pauseAt);
    } else {
      await audioEngine.play(projectRef.current, playheadSec);
      setSources({ ...audioEngine.getAllSources() });
      setIsPlaying(true);
    }
  }, [isPlaying, playheadSec]);

  const handleStop = () => {
    audioEngine.stop();
    setIsPlaying(false);
    if (isRecording) {
      void handleToggleRecord();
    }
    setPlayheadSec(0);
  };

  const handleRewind = () => {
    const wasPlaying = isPlaying;
    audioEngine.stop();
    setPlayheadSec(0);
    if (wasPlaying) {
      void audioEngine.play(project, 0);
    }
  };

  const handleSeekPlayhead = (nextTimeSec: number) => {
    setPlayheadSec(nextTimeSec);
    if (isPlaying) {
      void audioEngine.play(project, nextTimeSec);
    }
  };

  const beginRecordingCapture = async (startAtSec: number) => {
    const cfg = recordingConfigRef.current;
    const proj = projectRef.current;
    punchStoppingRef.current = false;
    try {
      if (!isPlaying) {
        await audioEngine.play(proj, startAtSec);
        setIsPlaying(true);
      }
      await audioEngine.startMicrophoneRecording(proj, startAtSec, cfg);
      setIsRecording(true);
    } catch {
      showNotice(
        'Microphone access unavailable or denied. Switch Input Source to "Internal Studio Bus" in Record Studio to capture live DAW audio.'
      );
    }
  };

  const handleToggleRecord = async () => {
    if (countInTimerRef.current !== null) {
      window.clearInterval(countInTimerRef.current);
      countInTimerRef.current = null;
      setCountInLabel(null);
      return;
    }

    if (isRecording) {
      const cfg = recordingConfigRef.current;
      const keepMonitor = isInputMonitoringRef.current;
      const rec = audioEngine.stopMicrophoneRecording(cfg, keepMonitor);
      setIsRecording(false);
      punchStoppingRef.current = false;
      if (rec) {
        const srcId = `src-rec-${Date.now()}`;
        audioEngine.registerSourceBuffer(srcId, rec.buffer);
        setSources({ ...audioEngine.getAllSources() });

        const targetTrack =
          projectRef.current.tracks.find((t) => t.recordArm) ??
          projectRef.current.tracks.find((t) => t.id === selectedTrackId) ??
          projectRef.current.tracks[0];

        if (targetTrack) {
          const prefix = cfg.inputMode === 'internal-bus' ? 'Bus_Take' : 'Mic_Take';
          const clipName = `${prefix}_${new Date().toLocaleTimeString([], { hour12: false })}.wav`;
          const clipId = `clip-rec-${Date.now()}`;
          const newClip: AudioClip = {
            id: clipId,
            sourceId: srcId,
            name: clipName,
            startTimeSec: rec.startTimeSec,
            durationSec: Math.max(0.25, rec.durationSec),
            sourceOffsetSec: 0,
            fadeInSec: 0.015,
            fadeOutSec: 0.04,
            fadeInCurve: 'linear',
            fadeOutCurve: 'linear',
            gainDb: 0,
            timeStretchRate: 1.0,
            pitchShiftSemitones: 0,
            color: targetTrack.color,
            origin: 'recording',
          };
          commitProject((prev) => ({
            ...prev,
            tracks: prev.tracks.map((t) =>
              t.id === targetTrack.id ? { ...t, clips: [...t.clips, newClip] } : t
            ),
          }));
          setSelectedClipId(newClip.id);
          setRecordedTakes((prev) => [
            {
              id: `take-${Date.now()}`,
              sourceId: srcId,
              clipId,
              trackId: targetTrack.id,
              trackName: targetTrack.name,
              name: clipName,
              startTimeSec: rec.startTimeSec,
              durationSec: Math.max(0.25, rec.durationSec),
              peakDbfs: rec.peakDbfs,
              inputMode: cfg.inputMode,
              createdAt: new Date().toLocaleTimeString([], { hour12: false }),
            },
            ...prev,
          ]);
          showNotice(
            `Recorded ${rec.durationSec.toFixed(2)}s take onto "${targetTrack.name}" (Peak ${rec.peakDbfs <= -90 ? '-∞' : `${rec.peakDbfs.toFixed(1)} dBFS`}).`
          );
        }
      }
      return;
    }

    const cfg = recordingConfigRef.current;
    const startSec = cfg.punchEnabled ? cfg.punchInSec : playheadSec;
    if (cfg.punchEnabled) {
      setPlayheadSec(startSec);
    }

    if (cfg.countInBars > 0) {
      const beatsPerBar = projectRef.current.timeSignatureNum || 4;
      let remaining = cfg.countInBars * beatsPerBar;
      const beatMs = (60 / Math.max(40, projectRef.current.bpm)) * 1000;
      audioEngine.ensureInitialized(projectRef.current);
      setCountInLabel(formatCountInBeatLabel(remaining, beatsPerBar));
      void audioEngine.previewMetronomeClick(true, projectRef.current.metronomeVolume ?? 0.45);

      countInTimerRef.current = window.setInterval(() => {
        remaining -= 1;
        if (remaining <= 0) {
          if (countInTimerRef.current !== null) {
            window.clearInterval(countInTimerRef.current);
            countInTimerRef.current = null;
          }
          setCountInLabel(null);
          void beginRecordingCapture(startSec);
        } else {
          setCountInLabel(formatCountInBeatLabel(remaining, beatsPerBar));
          const isDownbeat = remaining % beatsPerBar === 0;
          void audioEngine.previewMetronomeClick(
            isDownbeat,
            projectRef.current.metronomeVolume ?? 0.45
          );
        }
      }, beatMs);
      return;
    }

    await beginRecordingCapture(startSec);
  };

  const updateTrack = useCallback(
    (trackId: string, patch: Partial<Track>) => {
      commitProject(
        (prev) => ({
          ...prev,
          tracks: prev.tracks.map((t) => (t.id === trackId ? { ...t, ...patch } : t)),
        }),
        400
      );
    },
    [commitProject]
  );

  const updateTrackFx = useCallback(
    (trackId: string, updater: (fx: TrackFxState) => TrackFxState) => {
      commitProject(
        (prev) => ({
          ...prev,
          tracks: prev.tracks.map((t) =>
            t.id === trackId ? { ...t, fx: updater(t.fx) } : t
          ),
        }),
        400
      );
    },
    [commitProject]
  );

  const handleUpdateClip = useCallback(
    (trackId: string, clipId: string, patch: Partial<AudioClip>) => {
      commitProject(
        (prev) => ({
          ...prev,
          tracks: prev.tracks.map((t) =>
            t.id === trackId
              ? {
                  ...t,
                  clips: t.clips.map((c) => (c.id === clipId ? { ...c, ...patch } : c)),
                }
              : t
          ),
        }),
        400
      );
    },
    [commitProject]
  );

  const handleMoveClipToTrack = useCallback(
    (sourceTrackId: string, targetTrackId: string, clipId: string, startTimeSec: number) => {
      if (sourceTrackId === targetTrackId) return;
      const current = projectRef.current;
      const sourceTrack = current.tracks.find((track) => track.id === sourceTrackId);
      const targetTrack = current.tracks.find((track) => track.id === targetTrackId);
      const clip = sourceTrack?.clips.find((item) => item.id === clipId);
      if (!sourceTrack || !targetTrack || !clip) return;

      commitProject((prev) => ({
        ...prev,
        tracks: prev.tracks.map((track) => {
          if (track.id === sourceTrackId) {
            return { ...track, clips: track.clips.filter((item) => item.id !== clipId) };
          }
          if (track.id === targetTrackId) {
            return { ...track, clips: [...track.clips, { ...clip, startTimeSec }] };
          }
          return track;
        }),
      }), 0);
      setSelectedTrackId(targetTrackId);
      showNotice(`Moved "${clip.name}" to "${targetTrack.name}".`);
    },
    [commitProject, showNotice]
  );

  const handleSplitClip = useCallback(
    (trackId: string, clipId: string, splitTimeSec: number) => {
      commitProject((prev) => {
        let nextSelectedId = selectedClipId;
        const nextTracks = prev.tracks.map((t) => {
          if (t.id !== trackId) return t;
          const target = t.clips.find((c) => c.id === clipId);
          if (!target) return t;
          const split = splitClipAtTime(
            target,
            splitTimeSec,
            () => `clip-${Date.now()}-${Math.floor(Math.random() * 1000)}`
          );
          if (!split) return t;
          nextSelectedId = split[1].id;
          return {
            ...t,
            clips: t.clips.flatMap((c) => (c.id === clipId ? split : [c])),
          };
        });
        setSelectedClipId(nextSelectedId);
        return { ...prev, tracks: nextTracks };
      });
    },
    [commitProject, selectedClipId]
  );

  const handleDeleteClip = useCallback(
    (trackId: string, clipId: string) => {
      commitProject((prev) => ({
        ...prev,
        tracks: prev.tracks.map((t) =>
          t.id === trackId
            ? { ...t, clips: t.clips.filter((c) => c.id !== clipId) }
            : t
        ),
      }));
      setSelectedClipId(null);
    },
    [commitProject]
  );

  const handleDuplicateClip = useCallback(
    (trackId: string, clipId: string) => {
      commitProject((prev) => ({
        ...prev,
        tracks: prev.tracks.map((t) => {
          if (t.id !== trackId) return t;
          const src = t.clips.find((c) => c.id === clipId);
          if (!src) return t;
          const copy: AudioClip = {
            ...src,
            id: `clip-${Date.now()}`,
            startTimeSec: src.startTimeSec + src.durationSec,
          };
          return { ...t, clips: [...t.clips, copy] };
        }),
      }));
    },
    [commitProject]
  );

  const handleNormalizeClip = useCallback(
    (trackId: string, clipId: string) => {
      const track = projectRef.current.tracks.find((t) => t.id === trackId);
      const clip = track?.clips.find((c) => c.id === clipId);
      if (!clip) return;
      const buf = audioEngine.getSourceBuffer(clip.sourceId);
      if (!buf) {
        showNotice('Clip audio buffer unavailable for peak normalization.');
        return;
      }
      const sr = buf.sampleRate;
      const startSample = Math.floor(clip.sourceOffsetSec * sr);
      const lenSamples = Math.floor(clip.durationSec * sr);
      const ch0 = buf.getChannelData(0);
      const ch1 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : ch0;
      const peakDb = computeClipPeakDb(ch0, ch1, startSample, lenSamples);
      const normDb = computeNormalizeGainDb(peakDb, -0.5);

      commitProject((prev) => ({
        ...prev,
        tracks: prev.tracks.map((t) =>
          t.id === trackId
            ? {
                ...t,
                clips: t.clips.map((c) =>
                  c.id === clipId ? { ...c, gainDb: normDb } : c
                ),
              }
            : t
        ),
      }));
      showNotice(
        `Normalized "${clip.name}" peak (${peakDb.toFixed(1)} dBFS -> -0.5 dBFS, clip gain ${normDb > 0 ? '+' : ''}${normDb.toFixed(1)} dB).`
      );
    },
    [commitProject, showNotice]
  );

  const handleReverseClip = useCallback(
    (trackId: string, clipId: string) => {
      const track = projectRef.current.tracks.find((t) => t.id === trackId);
      const clip = track?.clips.find((c) => c.id === clipId);
      if (!clip) return;
      const srcBuf = audioEngine.getSourceBuffer(clip.sourceId);
      if (!srcBuf) return;

      const ctx = audioEngine.ensureInitialized(projectRef.current);
      const ch0 = srcBuf.getChannelData(0);
      const ch1 = srcBuf.numberOfChannels > 1 ? srcBuf.getChannelData(1) : ch0;
      const rev = reverseStereoData(ch0, ch1);

      const newBuf = ctx.createBuffer(2, srcBuf.length, srcBuf.sampleRate);
      newBuf.getChannelData(0).set(rev.left);
      newBuf.getChannelData(1).set(rev.right);

      const newSourceId = `src-rev-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
      audioEngine.registerSourceBuffer(newSourceId, newBuf);
      setSources({ ...audioEngine.getAllSources() });

      const nextReversed = !clip.reversed;
      commitProject((prev) => ({
        ...prev,
        tracks: prev.tracks.map((t) =>
          t.id === trackId
            ? {
                ...t,
                clips: t.clips.map((c) =>
                  c.id === clipId
                    ? { ...c, sourceId: newSourceId, reversed: nextReversed }
                    : c
                ),
              }
            : t
        ),
      }));
      showNotice(
        `${nextReversed ? 'Reversed' : 'Restored forward'} playback for "${clip.name}".`
      );
    },
    [commitProject, showNotice]
  );

  const handleAddAutomationPoint = useCallback(
    (trackId: string, timeSec: number, value01: number) => {
      commitProject((prev) => ({
        ...prev,
        tracks: prev.tracks.map((t) => {
          if (t.id !== trackId) return t;
          const param = t.activeAutomationParam;
          const existing = t.automation[param] ?? [];
          const next = [
            ...existing.filter((p) => Math.abs(p.timeSec - timeSec) > 0.15),
            { id: `ak-${Date.now()}`, timeSec, value: Number(value01.toFixed(2)) },
          ];
          return {
            ...t,
            automation: { ...t.automation, [param]: next },
          };
        }),
      }));
    },
    [commitProject]
  );

  const handleAddTrack = () => {
    const idx = project.tracks.length;
    const color = TRACK_COLORS[idx % TRACK_COLORS.length];
    const newTrack: Track = {
      id: `trk-${Date.now()}`,
      name: `Audio Track ${idx + 1}`,
      role: 'audio',
      color,
      volumeDb: 0,
      pan: 0,
      inputGainDb: 0,
      mute: false,
      solo: false,
      phaseInvert: false,
      recordArm: false,
      sendReverb: 0.1,
      sendDelay: 0,
      sendPreFader: false,
      fx: createDefaultTrackFx('audio'),
      showAutomation: false,
      activeAutomationParam: 'volume',
      automation: {
        volume: [{ id: `ak-${Date.now()}`, timeSec: 0, value: 0.8 }],
        pan: [{ id: `akp-${Date.now()}`, timeSec: 0, value: 0.5 }],
        reverbMix: [{ id: `akr-${Date.now()}`, timeSec: 0, value: 0.1 }],
        eqPresence: [{ id: `ake-${Date.now()}`, timeSec: 0, value: 0.5 }],
      },
      clips: [],
    };
    setProject((prev) => ({ ...prev, tracks: [...prev.tracks, newTrack] }));
    setSelectedTrackId(newTrack.id);
  };

  const handleAddMidiTrack = () => {
    const stamp=Date.now();
    const base=projectRef.current.tracks.find(t=>t.role==='keys')??projectRef.current.tracks[0];
    if(!base)return;
    const id='trk-midi-'+stamp;
    const midiTrack:Track={
      ...base,id,name:'MIDI Instrument '+(projectRef.current.tracks.filter(t=>t.instrument||t.midiClips).length+1),
      role:'keys',color:'#D09A64',volumeDb:-8,pan:0,mute:false,solo:false,recordArm:false,
      clips:[],midiClips:[createStarterMidiClip('midi-'+stamp,0)],instrument:{...DEFAULT_MIDI_INSTRUMENT},
      fx:createDefaultTrackFx('keys'),showAutomation:false,activeAutomationParam:'volume',
      automation:{
        volume:[{id:'mv-'+stamp,timeSec:0,value:.8}],
        pan:[{id:'mp-'+stamp,timeSec:0,value:.5}],
        reverbMix:[{id:'mr-'+stamp,timeSec:0,value:.18}],
        eqPresence:[{id:'me-'+stamp,timeSec:0,value:.5}],
      },
    };
    commitProject(prev=>({...prev,tracks:[...prev.tracks,midiTrack]}));
    setSelectedTrackId(id);setActiveView('midi');showNotice('Created a native MIDI instrument track with an editable four-bar pattern.');
  };
  const handleUpdateMidiClips=(trackId:string,midiClips:import('./types/daw').MidiClip[])=>{
    commitProject(prev=>({...prev,tracks:prev.tracks.map(t=>t.id===trackId?{...t,midiClips}:t)}),120);
  };
  const handleUpdateMidiInstrument=(trackId:string,instrument:import('./types/daw').MidiInstrumentState)=>{
    commitProject(prev=>({...prev,tracks:prev.tracks.map(t=>t.id===trackId?{...t,instrument}:t)}),250);
  };

  const handleImportMidiSample = async (trackId:string,file:File,rootNote:number,lowVelocity:number,highVelocity:number,roundRobinGroup?:string,roundRobinOrder=1):Promise<void> => {
    const buffer=await audioEngine.decodeAudioFile(file,projectRef.current);
    const sourceId='src-midi-sample-'+Date.now();
    audioEngine.registerSourceBuffer(sourceId,buffer);
    setSources({...audioEngine.getAllSources()});
    commitProject(prev=>({...prev,tracks:prev.tracks.map(track=>track.id===trackId?{
      ...track,
      instrument:{
        ...(track.instrument??DEFAULT_MIDI_INSTRUMENT),
        sampleZones:(()=>{
          const incoming={id:'zone-'+Date.now(),name:file.name,sourceId,rootNote,lowNote:0,highNote:127,lowVelocity,highVelocity,roundRobinGroup:roundRobinGroup?.trim()||undefined,roundRobinOrder:Math.max(1,roundRobinOrder),loop:false};
          const all=[...(track.instrument?.sampleZones??[]),incoming];
          const roots=[...new Set(all.map(zone=>zone.rootNote))].sort((a,b)=>a-b);
          return all.map(zone=>{
            const index=roots.indexOf(zone.rootNote);
            return {...zone,lowNote:index===0?0:Math.floor((roots[index-1]+zone.rootNote)/2)+1,
              highNote:index===roots.length-1?127:Math.floor((zone.rootNote+roots[index+1])/2)};
          });
        })(),
        sampleLoop:false,
        outputLevel:Math.min(.7,track.instrument?.outputLevel??.7),
      },
    }:track)}));
  };

  const handleRenderThroughNativePlugin = async (file:File,format:'VST3'|'AU'):Promise<void> => {
    const bridge=window.cadenceDesktop;
    if(!bridge?.nativePluginRequest)throw new Error('Native plugin bridge is unavailable. Use the packaged desktop app.');
    const currentProject=projectRef.current;
    const source=await audioEngine.decodeAudioFile(file,currentProject);
    const inputL=source.getChannelData(0);
    const inputR=source.numberOfChannels>1?source.getChannelData(1):inputL;
    const outputL=new Float32Array(source.length);
    const outputR=new Float32Array(source.length);
    const command=format==='VST3'?'process-vst3':'process-au';
    const blockSize=48000;
    for(let offset=0;offset<source.length;offset+=blockSize){
      const end=Math.min(source.length,offset+blockSize);
      const response=await bridge.nativePluginRequest({
        command,
        left:Array.from(inputL.subarray(offset,end)),
        right:Array.from(inputR.subarray(offset,end)),
        samplePosition:offset,
      });
      if(!response||!Array.isArray(response.left)||!Array.isArray(response.right)||
        response.left.length!==end-offset||response.right.length!==end-offset){
        throw new Error('Native plugin host returned an invalid audio block.');
      }
      outputL.set(response.left,offset);
      outputR.set(response.right,offset);
    }
    const context=audioEngine.ensureInitialized(currentProject);
    const rendered=context.createBuffer(2,source.length,source.sampleRate);
    rendered.getChannelData(0).set(outputL);
    rendered.getChannelData(1).set(outputR);
    const sourceId='src-native-plugin-'+Date.now();
    audioEngine.registerSourceBuffer(sourceId,rendered);
    setSources({...audioEngine.getAllSources()});
    const target=currentProject.tracks.find(item=>item.id===selectedTrackId)||currentProject.tracks[0];
    if(!target)throw new Error('Create an audio track before rendering through a native plug-in.');
    const clip:AudioClip={
      id:'clip-native-plugin-'+Date.now(),sourceId,
      name:file.name.replace(/\.[^.]+$/,'')+' - '+format+' processed',
      startTimeSec:playheadSec,durationSec:rendered.duration,sourceOffsetSec:0,
      fadeInSec:0.01,fadeOutSec:0.03,fadeInCurve:'linear',fadeOutCurve:'linear',
      gainDb:0,timeStretchRate:1,pitchShiftSemitones:0,color:target.color,origin:'stem-dsp',
    };
    commitProject(prev=>({...prev,tracks:prev.tracks.map(item=>item.id===target.id?{...item,clips:[...item.clips,clip]}:item)}));
    setSelectedClipId(clip.id);
    showNotice('Rendered '+file.name+' through the native '+format+' host and added a new processed clip.');
  };

  const handleImportAudioFile = async (file: File) => {
    try {
      const buffer = await audioEngine.decodeAudioFile(file, project);
      const srcId = `src-import-${Date.now()}`;
      audioEngine.registerSourceBuffer(srcId, buffer);
      setSources({ ...audioEngine.getAllSources() });

      const targetTrack =
        project.tracks.find((t) => t.id === selectedTrackId) ?? project.tracks[0];
      if (!targetTrack) return;

      const clip: AudioClip = {
        id: `clip-import-${Date.now()}`,
        sourceId: srcId,
        name: file.name,
        startTimeSec: playheadSec,
        durationSec: buffer.duration,
        sourceOffsetSec: 0,
        fadeInSec: 0.02,
        fadeOutSec: 0.05,
        fadeInCurve: 'linear',
        fadeOutCurve: 'linear',
        gainDb: 0,
        timeStretchRate: 1.0,
        pitchShiftSemitones: 0,
        color: targetTrack.color,
        origin: 'import',
      };

      setProject((prev) => ({
        ...prev,
        tracks: prev.tracks.map((t) =>
          t.id === targetTrack.id ? { ...t, clips: [...t.clips, clip] } : t
        ),
      }));
      setSelectedClipId(clip.id);
      showNotice(`Imported "${file.name}" (${buffer.duration.toFixed(1)}s) to ${targetTrack.name}.`);
    } catch {
      showNotice('Could not decode audio file. Ensure WAV, MP3, FLAC, OGG, or AAC format.');
    }
  };

  const handleSaveProjectJson = async () => {
    try {
      const archive = await createProjectArchive(
        project,
        audioEngine.getAllSources(),
        recordedTakes
      );
      const filename = `${project.name.replace(/[^a-z0-9_-]+/gi, '_') || 'Cadence_Project'}.cadence`;
      triggerDownload(archive, filename);
      const sourceCount = new Set(
        project.tracks.flatMap((track) => track.clips.map((clip) => clip.sourceId))
      ).size;
      showNotice(`Saved "${project.name}" with ${sourceCount} embedded audio source(s).`);
    } catch (error) {
      showNotice(error instanceof Error ? error.message : 'Could not save Cadence project archive.');
    }
  };

  const handleLoadProjectJson = async (file: File) => {
    try {
      if (file.name.toLowerCase().endsWith('.cadence')) {
        const loaded = await loadProjectArchive(
          file,
          (data, loadedProject) => audioEngine.decodeAudioData(data, loadedProject)
        );
        audioEngine.stop();
        audioEngine.replaceSourceBuffers(loaded.sources);
        setSources({ ...loaded.sources });
        setIsPlaying(false);
        const migratedProject = normalizeProjectFx(loaded.project);
        setProject(migratedProject);
        setRecordedTakes(loaded.recordedTakes);
        setHistoryPast([]);
        setHistoryFuture([]);
        if (migratedProject.tracks[0]) setSelectedTrackId(migratedProject.tracks[0].id);
        setSelectedClipId(migratedProject.tracks[0]?.clips[0]?.id ?? null);
        showNotice(
          `Loaded "${loaded.project.name}" with ${Object.keys(loaded.sources).length} audio source(s).`
        );
        return;
      }

      // Backward compatibility for older metadata-only .json project files.
      const parsed = JSON.parse(await file.text()) as unknown;
      if (!isDawProject(parsed)) throw new Error('Invalid or unsupported project JSON file.');
      audioEngine.stop();
      setIsPlaying(false);
      const migratedProject = normalizeProjectFx(parsed);
      setProject(migratedProject);
      setRecordedTakes([]);
      setHistoryPast([]);
      setHistoryFuture([]);
      if (migratedProject.tracks[0]) setSelectedTrackId(migratedProject.tracks[0].id);
      setSelectedClipId(migratedProject.tracks[0]?.clips[0]?.id ?? null);
      const missing = [
        ...new Set(migratedProject.tracks.flatMap((track) => track.clips.map((clip) => clip.sourceId))),
      ].filter((sourceId) => !audioEngine.getSourceBuffer(sourceId));
      setSources({ ...audioEngine.getAllSources() });
      showNotice(
        missing.length > 0
          ? `Loaded legacy project metadata, but ${missing.length} audio source(s) were not embedded. Use .cadence archives to preserve audio.`
          : `Loaded legacy project "${parsed.name}".`
      );
    } catch (error) {
      showNotice(error instanceof Error ? error.message : 'Could not open this project file.');
    }
  };

  const handleRunMidSideSeparation = async (params: {
    target: 'mix' | string;
    vocalLowCutHz: number;
    vocalHighCutHz: number;
    centerFocus: number;
    sideBoostDb: number;
  }): Promise<number> => {
    const ctx = audioEngine.ensureInitialized(project);
    const sr = ctx.sampleRate || 48000;
    const allSources = { ...audioEngine.getAllSources() };

    let durationSec = 16;
    const tracksToMix =
      params.target === 'mix'
        ? project.tracks
        : project.tracks.filter((t) => t.id === params.target);

    for (const t of tracksToMix) {
      for (const c of t.clips) {
        durationSec = Math.max(durationSec, c.startTimeSec + c.durationSec);
      }
    }

    const numFrames = Math.floor(durationSec * sr);
    const mixL = new Float32Array(numFrames);
    const mixR = new Float32Array(numFrames);

    for (const t of tracksToMix) {
      for (const c of t.clips) {
        const buf = allSources[c.sourceId];
        if (!buf) continue;
        const ch0 = buf.getChannelData(0);
        const ch1 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : ch0;
        const startFrame = Math.floor(c.startTimeSec * sr);
        const offsetFrame = Math.floor(c.sourceOffsetSec * sr);
        const lenFrames = Math.floor(c.durationSec * sr);

        for (let i = 0; i < lenFrames; i++) {
          const dst = startFrame + i;
          const src = offsetFrame + i;
          if (dst >= 0 && dst < numFrames && src >= 0 && src < ch0.length) {
            mixL[dst] += ch0[src] * 0.7;
            mixR[dst] += ch1[src] * 0.7;
          }
        }
      }
    }

    const stems = separateStemsMidSide(mixL, mixR, {
      vocalLowCutHz: params.vocalLowCutHz,
      vocalHighCutHz: params.vocalHighCutHz,
      centerFocus: params.centerFocus,
      sideBoostDb: params.sideBoostDb,
      sampleRate: sr,
    });

    const stemSpecs: {
      label: string;
      color: string;
      l: Float32Array;
      r: Float32Array;
    }[] = [
      { label: 'Stem: Vocals (Mid)', color: '#FB7185', l: stems.vocalsL, r: stems.vocalsR },
      {
        label: 'Stem: Instrumental (Side)',
        color: '#34D399',
        l: stems.instrumentalL,
        r: stems.instrumentalR,
      },
      { label: 'Stem: Bass (<165Hz)', color: '#38BDF8', l: stems.bassL, r: stems.bassR },
      { label: 'Stem: Drums', color: '#F59E0B', l: stems.drumsL, r: stems.drumsR },
    ];

    const newTracks: Track[] = [];
    const stamp = Date.now();

    stemSpecs.forEach((spec, idx) => {
      const buf = ctx.createBuffer(2, numFrames, sr);
      buf.getChannelData(0).set(spec.l);
      buf.getChannelData(1).set(spec.r);

      const srcId = `src-stem-${stamp}-${idx}`;
      audioEngine.registerSourceBuffer(srcId, buf);

      newTracks.push({
        id: `trk-stem-${stamp}-${idx}`,
        name: spec.label,
        role: 'stem',
        color: spec.color,
        volumeDb: -2,
        pan: 0,
        inputGainDb: 0,
        mute: idx > 0, // Audition isolated Vocal stem first, others muted ready for solo/mix
        solo: false,
        phaseInvert: false,
        recordArm: false,
        sendReverb: 0,
        sendDelay: 0,
        sendPreFader: false,
        fx: createDefaultTrackFx('stem'),
        showAutomation: false,
        activeAutomationParam: 'volume',
        automation: {
          volume: [{ id: `ak-s-${stamp}-${idx}`, timeSec: 0, value: 0.78 }],
          pan: [{ id: `akp-s-${stamp}-${idx}`, timeSec: 0, value: 0.5 }],
          reverbMix: [{ id: `akr-s-${stamp}-${idx}`, timeSec: 0, value: 0 }],
          eqPresence: [{ id: `ake-s-${stamp}-${idx}`, timeSec: 0, value: 0.5 }],
        },
        clips: [
          {
            id: `clip-stem-${stamp}-${idx}`,
            sourceId: srcId,
            name: `${spec.label.replace(/[:()<> ]+/g, '_')}.wav`,
            startTimeSec: 0,
            durationSec,
            sourceOffsetSec: 0,
            fadeInSec: 0.02,
            fadeOutSec: 0.05,
            fadeInCurve: 'linear',
            fadeOutCurve: 'linear',
            gainDb: 0,
            timeStretchRate: 1,
            pitchShiftSemitones: 0,
            color: spec.color,
          },
        ],
      });
    });

    setSources({ ...audioEngine.getAllSources() });
    setProject((prev) => ({
      ...prev,
      tracks: [...prev.tracks, ...newTracks],
    }));

    return newTracks.length;
  };

  const handleAnalyzeMaster = async () => {
    const res = await audioEngine.renderOfflineMasterAnalysis(project);
    return {
      integratedLufs: res.integratedLufs,
      truePeakDb: res.truePeakDb,
      durationSec: res.durationSec,
      byteLength: res.wavBuffer.byteLength,
      gainAppliedDb: res.gainAppliedDb,
    };
  };

  const handleExportMaster = async () => {
    const res = await audioEngine.renderOfflineMasterAnalysis(project);
    triggerDownload(
      new Blob([res.wavBuffer], { type: 'audio/wav' }),
      `${project.name.replace(/[^a-z0-9_-]+/gi, '_')}_MASTER.wav`
    );
    return {
      integratedLufs: res.integratedLufs,
      truePeakDb: res.truePeakDb,
      durationSec: res.durationSec,
      byteLength: res.wavBuffer.byteLength,
      gainAppliedDb: res.gainAppliedDb,
    };
  };

  const handleSendToKinetix = async () => {
    if (!onSendToKinetix || isSendingToKinetix || isSendingStems) return;
    setIsSendingToKinetix(true);
    try {
      const result = await audioEngine.renderOfflineMasterAnalysis(projectRef.current);
      const safeName = projectRef.current.name.replace(/[^a-z0-9_-]+/gi, '_') || 'Cadence_Audio';
      const file = new File(
        [result.wavBuffer],
        `${safeName}_AUDIO-STUDIO.wav`,
        { type: 'audio/wav' }
      );
      await onSendToKinetix(file);
      showNotice('Rendered master mix sent back to Kinetix.');
    } catch (error) {
      showNotice(error instanceof Error ? error.message : 'Could not render the Kinetix handoff mix.');
    } finally {
      setIsSendingToKinetix(false);
    }
  };

  const handleSendStemsToKinetix = async () => {
    if (!onSendStemsToKinetix || isSendingStems || isSendingToKinetix) return;
    const snapshot = projectRef.current;
    const renderableTracks = snapshot.tracks.filter(
      (track) => track.clips.length > 0 || (track.midiClips?.length ?? 0) > 0
    );
    if (renderableTracks.length === 0) {
      showNotice('There are no audio or MIDI tracks to send to Kinetix.');
      return;
    }

    setIsSendingStems(true);
    const stems: CadenceAudioStudioStem[] = [];
    let failedTracks = 0;
    try {
      // Render one track at a time to avoid allocating several large WAV buffers concurrently.
      for (let index = 0; index < renderableTracks.length; index += 1) {
        const track = renderableTracks[index];
        setNoticeMessage(`Rendering stem ${index + 1} of ${renderableTracks.length} · ${track.name}`);
        try {
          const rendered = await audioEngine.renderOfflineMasterAnalysis(snapshot, [track.id]);
          const safeName = track.name.replace(/[^a-z0-9_-]+/gi, '_') || `Track_${index + 1}`;
          const file = new File([rendered.wavBuffer], `${safeName}_STEM.wav`, { type: 'audio/wav' });
          stems.push({
            file,
            trackId: track.kinetixSourceTrackId || track.id,
            trackName: track.name,
            trackColor: track.color,
            durationSec: rendered.durationSec,
          });
        } catch {
          failedTracks += 1;
        }
      }

      if (stems.length === 0) {
        throw new Error('No tracks could be rendered. Check the source audio and try again.');
      }
      await onSendStemsToKinetix(stems);
      showNotice(
        `Sent ${stems.length} editable audio stem(s) to Kinetix${failedTracks ? ` · ${failedTracks} track(s) failed` : ''}.`
      );
    } catch (error) {
      showNotice(error instanceof Error ? error.message : 'Could not render the Kinetix audio stems.');
    } finally {
      setIsSendingStems(false);
    }
  };

  const handleExportStems = async () => {
    let totalBytes = 0;
    for (const track of project.tracks) {
      const wav = await audioEngine.renderOfflineWav(project, [track.id]);
      totalBytes += wav.byteLength;
      triggerDownload(
        new Blob([wav], { type: 'audio/wav' }),
        `${track.name.replace(/[^a-z0-9_-]+/gi, '_')}_STEM.wav`
      );
    }
    return { totalBytes, trackCount: project.tracks.length };
  };

  const updateMaster = (patch: Partial<MasterBusState>) => {
    commitProject((prev) => ({ ...prev, master: { ...prev.master, ...patch } }), 400);
  };

  const copyrightScan = useMemo(
    () => scanProjectCopyright(project, sources),
    [project, sources]
  );

  const insertGeneratedBuffer = useCallback(
    (
      buf: AudioBuffer,
      clipName: string,
      startTimeSec: number,
      targetTrackId?: string,
      origin: AudioClip['origin'] = 'generative-ai'
    ) => {
      const srcId = `src-gen-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
      audioEngine.registerSourceBuffer(srcId, buf);
      setSources({ ...audioEngine.getAllSources() });

      const targetTrack =
        projectRef.current.tracks.find((t) => t.id === targetTrackId) ??
        projectRef.current.tracks.find((t) => t.id === selectedTrackId) ??
        projectRef.current.tracks[0];
      if (!targetTrack) return;

      const clip: AudioClip = {
        id: `clip-gen-${Date.now()}`,
        sourceId: srcId,
        name: clipName,
        startTimeSec: Math.max(0, startTimeSec),
        durationSec: buf.duration,
        sourceOffsetSec: 0,
        fadeInSec: 0.02,
        fadeOutSec: 0.06,
        fadeInCurve: 'linear',
        fadeOutCurve: 'exponential',
        gainDb: 0,
        timeStretchRate: 1,
        pitchShiftSemitones: 0,
        color: targetTrack.color,
        origin,
      };

      commitProject((prev) => ({
        ...prev,
        tracks: prev.tracks.map((t) =>
          t.id === targetTrack.id ? { ...t, clips: [...t.clips, clip] } : t
        ),
      }));
      setSelectedClipId(clip.id);
    },
    [commitProject, selectedTrackId]
  );

  const handlePlaceFoleyAtHitpoint = (hp: VideoHitpoint) => {
    const ctx = audioEngine.ensureInitialized(project);
    const prompt = hp.type === 'scene-cut' ? 'cinematic sub impact' : 'footsteps foley';
    const buf = generatePromptAudioBuffer(ctx, prompt, project.bpm, 'A', 1.5);
    const name = `Foley_${hp.type}_F${hp.frameNumber}.wav`;
    insertGeneratedBuffer(buf, name, hp.timeSec, 'trk-drums', 'generative-ai');
    showNotice(`Placed Foley SFX "${name}" at SMPTE frame ${hp.frameNumber}.`);
  };

  const handleGeneratePromptAudio = async (params: {
    prompt: string;
    musicalKey: string;
    durationSec: number;
    category: 'sfx' | 'loop';
  }): Promise<string> => {
    const ctx = audioEngine.ensureInitialized(project);
    const buf = generatePromptAudioBuffer(
      ctx,
      params.prompt,
      project.bpm,
      params.musicalKey,
      params.durationSec
    );
    const cleanName = `${params.prompt.slice(0, 22).replace(/[^a-z0-9]+/gi, '_')}_${params.musicalKey}.wav`;
    insertGeneratedBuffer(buf, cleanName, playheadSec, undefined, 'generative-ai');
    return cleanName;
  };

  const handleGenerateMidiVocal = async (params: {
    lyrics: string;
    musicalKey: string;
    melodyPattern: 'anthem' | 'ballad' | 'hook';
  }): Promise<string> => {
    const ctx = audioEngine.ensureInitialized(project);
    const buf = generateMidiToVocalGuide(
      ctx,
      params.lyrics,
      project.bpm,
      params.musicalKey,
      params.melodyPattern
    );
    const name = `AI_GuideVox_${params.musicalKey}_${project.bpm}BPM.wav`;
    insertGeneratedBuffer(buf, name, playheadSec, 'trk-vocal', 'generative-ai');
    return name;
  };

  const handleRenderDrumPattern = async (
    pattern: DrumStepPattern,
    swingPct: number,
    targetTrackId: string
  ): Promise<string> => {
    const ctx = audioEngine.ensureInitialized(project);
    const sr = ctx.sampleRate || 48000;
    const stereo = synthesizeDrumStepBuffer(pattern, project.bpm, sr, swingPct);
    const buf = ctx.createBuffer(2, stereo.left.length, sr);
    buf.getChannelData(0).set(stereo.left);
    buf.getChannelData(1).set(stereo.right);
    const name = `DrumSeq_${project.bpm}BPM_${swingPct}pct.wav`;
    insertGeneratedBuffer(buf, name, playheadSec, targetTrackId, 'generative-ai');
    showNotice(`Rendered 16-step drum pattern "${name}" onto timeline.`);
    return name;
  };

  const handleRenderSynthSequence = async (
    notes: SynthSequenceNote[],
    waveform: SynthWaveform,
    cutoffHz: number,
    drive: number,
    targetTrackId: string
  ): Promise<string> => {
    const ctx = audioEngine.ensureInitialized(project);
    const sr = ctx.sampleRate || 48000;
    const stereo = synthesizePolySynthBuffer(
      notes,
      waveform,
      project.bpm,
      sr,
      cutoffHz,
      drive
    );
    const buf = ctx.createBuffer(2, stereo.left.length, sr);
    buf.getChannelData(0).set(stereo.left);
    buf.getChannelData(1).set(stereo.right);
    const name = `PolySynth_${waveform}_${project.bpm}BPM.wav`;
    insertGeneratedBuffer(buf, name, playheadSec, targetTrackId, 'generative-ai');
    showNotice(`Rendered polyphonic synth sequence "${name}" onto timeline.`);
    return name;
  };

  const handleToggleMetronome = () => {
    const nextEnabled = !project.metronomeEnabled;
    if (nextEnabled) {
      audioEngine.ensureInitialized(project);
      void audioEngine.previewMetronomeClick(true, project.metronomeVolume ?? 0.45);
    }
    commitProject((prev) => ({ ...prev, metronomeEnabled: nextEnabled }));
  };

  const handleChangeTimeSignature = (num: number, den: number) => {
    commitProject((prev) => ({
      ...prev,
      timeSignatureNum: num,
      timeSignatureDen: den,
    }));
  };

  // Global DAW Keyboard Shortcuts (Space = Play/Pause, Ctrl/Cmd+Z = Undo/Redo, Delete = Remove Clip)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        void handleTogglePlay();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }

      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedClipId && activeView === 'arrange') {
        const owner = projectRef.current.tracks.find((t) =>
          t.clips.some((c) => c.id === selectedClipId)
        );
        if (owner) {
          e.preventDefault();
          handleDeleteClip(owner.id, selectedClipId);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeView, handleDeleteClip, handleRedo, handleTogglePlay, handleUndo, selectedClipId]);

  return (
    <div
      className="h-screen w-screen flex flex-col bg-[#0E1014] text-[#E6E8EC] overflow-hidden"
      data-state={isPlaying ? 'playing' : 'stopped'}
    >
      <StudioMenuBar
        canUndo={historyPast.length > 0}
        canRedo={historyFuture.length > 0}
        activeView={activeView}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onSaveProject={handleSaveProjectJson}
        onLoadProject={(file) => void handleLoadProjectJson(file)}
        onImportAudio={(file) => void handleImportAudioFile(file)}
        onOpenExport={() => setIsExportOpen(true)}
        onSelectView={setActiveView}
        onClose={onClose}
      />
      <TopBar
        activeView={activeView}
        onSelectView={setActiveView}
        onOpenExport={() => setIsExportOpen(true)}
        onClose={onClose}
        onSendToKinetix={onSendToKinetix ? () => void handleSendToKinetix() : undefined}
        isSendingToKinetix={isSendingToKinetix}
        onSendStemsToKinetix={onSendStemsToKinetix ? () => void handleSendStemsToKinetix() : undefined}
        isSendingStems={isSendingStems}
      />

      <TransportBar
        projectName={project.name}
        isPlaying={isPlaying}
        isRecording={isRecording}
        loopEnabled={project.loopEnabled}
        metronomeEnabled={Boolean(project.metronomeEnabled)}
        canUndo={historyPast.length > 0}
        canRedo={historyFuture.length > 0}
        playheadSec={playheadSec}
        bpm={project.bpm}
        timeSignatureNum={project.timeSignatureNum}
        timeSignatureDen={project.timeSignatureDen}
        gridSnap={gridSnap}
        zoomPxPerSec={zoomPxPerSec}
        activeTool={activeTool}
        onTogglePlay={() => void handleTogglePlay()}
        onStop={handleStop}
        onToggleRecord={() => void handleToggleRecord()}
        onRewind={handleRewind}
        onToggleLoop={() =>
          commitProject((prev) => ({ ...prev, loopEnabled: !prev.loopEnabled }))
        }
        onToggleMetronome={handleToggleMetronome}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onChangeBpm={(bpm) => commitProject((prev) => ({ ...prev, bpm }), 400)}
        onChangeTimeSignature={handleChangeTimeSignature}
        onChangeGridSnap={setGridSnap}
        onChangeZoom={setZoomPxPerSec}
        onChangeTool={setActiveTool}
        onSaveProjectJson={handleSaveProjectJson}
        onLoadProjectJson={(f) => void handleLoadProjectJson(f)}
        onImportAudioFile={(f) => void handleImportAudioFile(f)}
      />

      {noticeMessage && (
        <div
          role="status"
          className="bg-[#181E29] border-b border-amber-500/40 px-4 py-1.5 text-xs text-amber-200 flex items-center justify-between"
        >
          <span>{noticeMessage}</span>
          <button
            type="button"
            onClick={() => setNoticeMessage(null)}
            className="text-amber-300 hover:text-white text-xs font-semibold"
          >
            Dismiss
          </button>
        </div>
      )}

      <main className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {activeView === 'arrange' && (
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <VideoSyncLane
              videoTrack={project.videoTrack}
              playheadSec={playheadSec}
              zoomPxPerSec={zoomPxPerSec}
              onUpdateVideoTrack={(patch) =>
                setProject((prev) => ({
                  ...prev,
                  videoTrack: { ...prev.videoTrack, ...patch },
                }))
              }
              onSeekPlayhead={handleSeekPlayhead}
              onPlaceFoleyAtHitpoint={handlePlaceFoleyAtHitpoint}
            />
            <div className="flex-1 min-h-0 flex overflow-hidden">
              <TrackHeaderList
                tracks={project.tracks}
                selectedTrackId={selectedTrackId}
                trackPeaks={meters.trackPeaks}
                onSelectTrack={setSelectedTrackId}
                onUpdateTrack={updateTrack}
                onAddTrack={handleAddTrack}
                onOpenTrackFx={(trackId) => {
                  setSelectedTrackId(trackId);
                  setActiveView('fx');
                }}
              />
              <TimelineCanvas
                tracks={project.tracks}
                sources={sources}
                bpm={project.bpm}
                timeSigNum={project.timeSignatureNum}
                playheadSec={playheadSec}
                loopEnabled={project.loopEnabled}
                loopStartSec={project.loopStartSec}
                loopEndSec={project.loopEndSec}
                zoomPxPerSec={zoomPxPerSec}
                gridSnap={gridSnap}
                activeTool={activeTool}
                selectedTrackId={selectedTrackId}
                selectedClipId={selectedClipId}
                onSeekPlayhead={handleSeekPlayhead}
                onSelectClip={(trackId, clipId) => {
                  setSelectedTrackId(trackId);
                  setSelectedClipId(clipId);
                }}
                onUpdateClip={handleUpdateClip}
                onMoveClipToTrack={handleMoveClipToTrack}
                onSplitClip={handleSplitClip}
                onDeleteClip={handleDeleteClip}
                onDuplicateClip={handleDuplicateClip}
                onNormalizeClip={handleNormalizeClip}
                onReverseClip={handleReverseClip}
                onAddAutomationPoint={handleAddAutomationPoint}
              />
            </div>
          </div>
        )}

        {activeView === 'mixer' && (
          <MixerConsole
            tracks={project.tracks}
            vcaGroups={project.vcaGroups ?? []}
            master={project.master}
            meters={meters}
            selectedTrackId={selectedTrackId}
            onSelectTrack={setSelectedTrackId}
            onUpdateTrack={updateTrack}
            onUpdateVcaGroup={(vcaId, patch) =>
              setProject((prev) => ({
                ...prev,
                vcaGroups: (prev.vcaGroups ?? []).map((v) =>
                  v.id === vcaId ? { ...v, ...patch } : v
                ),
              }))
            }
            onUpdateMaster={updateMaster}
            onAnalyzeMaster={handleAnalyzeMaster}
            onOpenExport={() => setIsExportOpen(true)}
          />
        )}

        {activeView === 'fx' && (
          <DspEffectsRack
            tracks={project.tracks}
            sources={sources}
            selectedTrackId={selectedTrackId}
            selectedClipId={selectedClipId}
            bpm={project.bpm}
            playheadSec={playheadSec}
            isPlaying={isPlaying}
            gainReductionDb={meters.trackGainReductionDb}
            nodeGraph={project.nodeGraph}
            onSelectTrack={setSelectedTrackId}
            onUpdateTrack={updateTrack}
            onUpdateTrackFx={updateTrackFx}
            onUpdateNodeGraph={(next) =>
              setProject((prev) => ({ ...prev, nodeGraph: next }))
            }
            onReplaceClipBuffer={(trackId, clipId, buffer, suffix) => {
              const nextSrcId = `src-psola-${Date.now()}`;
              audioEngine.registerSourceBuffer(nextSrcId, buffer);
              setSources({ ...audioEngine.getAllSources() });
              commitProject((prev) => ({
                ...prev,
                tracks: prev.tracks.map((t) =>
                  t.id === trackId
                    ? {
                        ...t,
                        clips: t.clips.map((c) =>
                          c.id === clipId
                            ? {
                                ...c,
                                sourceId: nextSrcId,
                                name: `${c.name.replace(/\.wav$/i, '')}${suffix}.wav`,
                                durationSec: buffer.duration,
                              }
                            : c
                        ),
                      }
                    : t
                ),
              }));
              showNotice('Rendered Pure-DSP Transient & PSOLA output onto timeline clip.');
            }}
          />
        )}

        {activeView === 'record' && (
          <RecordStudioPanel
            project={project}
            selectedTrackId={selectedTrackId}
            isRecording={isRecording}
            isMonitoring={isInputMonitoring}
            countInLabel={countInLabel}
            playheadSec={playheadSec}
            config={recordingConfig}
            takes={recordedTakes}
            onSetIsMonitoring={setIsInputMonitoring}
            onChangeConfig={(patch) =>
              setRecordingConfig((prev) => ({ ...prev, ...patch }))
            }
            onSelectArmedTrack={(trackId) => {
              setSelectedTrackId(trackId);
              commitProject((prev) => ({
                ...prev,
                tracks: prev.tracks.map((t) => ({
                  ...t,
                  recordArm: t.id === trackId,
                })),
              }));
            }}
            onToggleRecord={handleToggleRecord}
            onNormalizeTakeClip={handleNormalizeClip}
            onDeleteTake={(take) => {
              handleDeleteClip(take.trackId, take.clipId);
              setRecordedTakes((prev) => prev.filter((item) => item.id !== take.id));
              showNotice(`Deleted recorded take "${take.name}".`);
            }}
          />
        )}

        {activeView === 'midi' && (
          <PianoRollStudio
            bpm={project.bpm}
            tracks={project.tracks}
            selectedTrackId={selectedTrackId}
            playheadSec={playheadSec}
            onSelectTrack={setSelectedTrackId}
            onAddMidiTrack={handleAddMidiTrack}
            onUpdateMidiClips={handleUpdateMidiClips}
            onUpdateInstrument={handleUpdateMidiInstrument}
            onPreviewNote={(trackId,pitch)=>void audioEngine.previewMidiNote(projectRef.current,trackId,pitch)}
            onImportSample={handleImportMidiSample}
          />
        )}

        {activeView === 'plugins' && (
          <NativePluginHostPanel
            onProcessAudioFile={handleRenderThroughNativePlugin}
          />
        )}

        {activeView === 'generative' && (
          <GenerativeStudio
            bpm={project.bpm}
            tracks={project.tracks}
            onGeneratePromptAudio={handleGeneratePromptAudio}
            onGenerateMidiVocal={handleGenerateMidiVocal}
            onRunMidSideSeparation={handleRunMidSideSeparation}
            onRenderDrumPattern={handleRenderDrumPattern}
            onRenderSynthSequence={handleRenderSynthSequence}
          />
        )}

        {activeView === 'ecosystem' && (
          <StoreAndBlueprintView
            project={project}
            sources={sources}
            selectedTrackId={selectedTrackId}
            playheadSec={playheadSec}
            onApplyStoreFxPreset={(trackId, presetName, updater) => {
              updateTrackFx(trackId, updater);
              showNotice(`Installed store preset "${presetName}".`);
            }}
            onAddStoreLoop={async (name, prompt, key) => {
              await handleGeneratePromptAudio({
                prompt,
                musicalKey: key,
                durationSec: 4,
                category: 'loop',
              });
              showNotice(`Added store loop "${name}" to timeline.`);
            }}
            onApplyMacroProject={(nextProj, generated) => {
              if (generated.length > 0) {
                const ctx = audioEngine.ensureInitialized(nextProj);
                for (const item of generated) {
                  const buf = ctx.createBuffer(2, item.left.length, item.sampleRate);
                  buf.getChannelData(0).set(item.left);
                  buf.getChannelData(1).set(item.right);
                  audioEngine.registerSourceBuffer(item.sourceId, buf);
                }
                setSources({ ...audioEngine.getAllSources() });
              }
              setProject(nextProj);
              showNotice('Executed studio macro script across live project.');
            }}
          />
        )}
      </main>

      <ExportModal
        isOpen={isExportOpen}
        master={project.master}
        trackCount={project.tracks.length}
        copyrightScan={copyrightScan}
        onUpdateMaster={updateMaster}
        onExportMaster={handleExportMaster}
        onExportStems={handleExportStems}
        onClose={() => setIsExportOpen(false)}
      />
    </div>
  );
}

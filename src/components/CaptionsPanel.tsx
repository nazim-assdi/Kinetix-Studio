import React, { useMemo, useState } from 'react';
import { Captions, Plus, Trash2, Download, Sparkles, Wand2, Loader2, Scissors, AudioLines } from 'lucide-react';
import { CaptionCue, ProjectAsset, TimelineClip } from '../types/editor';
import { createLocalAudioReader, readPlaybackOrderedAudioSegment, sourceElapsedToTimelineOffset, transcribeLocalWhisper, WHISPER_LANGUAGES, type WhisperLanguage, type WhisperProgress } from '../engine/localWhisper';
import { detectSpeechIntervals, mergeSpeechIntervals, type SpeechInterval } from '../engine/speechAnalysis';
import { getClipSourceElapsedTime } from '../engine/keyframes';
import { generateSrtSubtitles } from '../engine/scopes';
import { RgbColorControl } from './RgbColorControl';

interface CaptionsPanelProps {
  assets: ProjectAsset[];
  allClips: TimelineClip[];
  selectedClip: TimelineClip | null;
  playheadTime: number;
  onCreateCaptionClip: () => void;
  onUpdateCaptions: (
    clipId: string,
    patch: Partial<NonNullable<TimelineClip['captionProps']>>
  ) => void;
  onApplySpeechCuts: (clipId: string, speechRanges: SpeechInterval[]) => void;
  onApplyPaperEdit: (clipId: string, cues: CaptionCue[]) => void;
}

export const CaptionsPanel: React.FC<CaptionsPanelProps> = ({
  assets,
  allClips,
  selectedClip,
  playheadTime,
  onCreateCaptionClip,
  onUpdateCaptions,
  onApplySpeechCuts,
  onApplyPaperEdit,
}) => {
  const [transcribing, setTranscribing] = useState(false);
  const [transcriptionMessage, setTranscriptionMessage] = useState('');
  const [transcriptionError, setTranscriptionError] = useState('');
  const [sourceMediaId, setSourceMediaId] = useState('');
  const [language, setLanguage] = useState<WhisperLanguage>('auto');
  const [thresholdDb, setThresholdDb] = useState(-42);
  const [minimumSilenceSeconds, setMinimumSilenceSeconds] = useState(0.45);
  const [speechProgress, setSpeechProgress] = useState(0);
  const [speechRanges, setSpeechRanges] = useState<SpeechInterval[]>([]);
  const [selectedPaperCueIds, setSelectedPaperCueIds] = useState<string[]>([]);
  const mediaClips = useMemo(() => allClips.filter((clip) =>
    (clip.kind === 'video' || clip.kind === 'audio') && Boolean(clip.src)
  ), [allClips]);
  const selectedMedia = mediaClips.find((clip) => clip.id === sourceMediaId) ??
    ((selectedClip?.kind === 'video' || selectedClip?.kind === 'audio') && selectedClip.src ? selectedClip : mediaClips[0]) ?? null;
  const selectedAsset = selectedMedia ? assets.find((asset) => asset.id === selectedMedia.assetId) ?? null : null;

  const captionClip =
    (selectedClip?.kind === 'caption' ? selectedClip : null) ??
    allClips.find((c) => c.kind === 'caption') ??
    null;
  const availablePaperEditCues = selectedMedia
    ? (captionClip?.captionProps?.cues ?? []).filter((cue) => Number.isFinite(cue.start) && Number.isFinite(cue.end) &&
        cue.end > cue.start && cue.end > selectedMedia.start && cue.start < selectedMedia.start + selectedMedia.duration && cue.text.trim().length > 0)
    : [];

  if (!captionClip || !captionClip.captionProps) {
    return (
      <div className="p-3 space-y-3" data-testid="captions-empty-panel">
        <div className="flex items-center gap-1.5">
          <Captions className="w-4 h-4 text-[#3B82F6]" />
          <span className="text-xs font-semibold text-[#E6E8EC]">
            Subtitles &amp; Broadcast Captions
          </span>
        </div>
        <p className="text-[11px] text-[#7E8594] leading-relaxed">
          Create a Premiere-style synced caption track with live burn-in styling
          and one-click `.srt` subtitle export.
        </p>
        <button
          type="button"
          onClick={onCreateCaptionClip}
          className="w-full py-2 px-3 rounded bg-[#3B82F6] hover:bg-[#2563EB] text-xs font-semibold text-white flex items-center justify-center gap-1.5"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Create Captions Track</span>
        </button>
      </div>
    );
  }

  const cp = captionClip.captionProps;

  const runLocalSpeechAnalysis = async (mode: 'transcribe' | 'silence') => {
    if (!selectedMedia?.src || transcribing) return;
    setTranscribing(true);
    setTranscriptionError('');
    setTranscriptionMessage(mode === 'transcribe' ? 'Preparing local Whisper…' : 'Analyzing audio levels locally…');
    setSpeechProgress(0);
    setSpeechRanges([]);
    const sourceStart = Math.max(0, selectedMedia.sourceIn ?? 0);
    const sourceDuration = Math.min(
      getClipSourceElapsedTime(selectedMedia, selectedMedia.duration),
      Math.max(0, (selectedAsset?.duration ?? Number.POSITIVE_INFINITY) - sourceStart),
    );
    if (!Number.isFinite(sourceDuration) || sourceDuration < 0.2) {
      setTranscriptionError('The selected clip does not contain a readable audio range.');
      setTranscribing(false);
      return;
    }

    let reader: Awaited<ReturnType<typeof createLocalAudioReader>> | null = null;
    const sourceSpeech: SpeechInterval[] = [];
    const generatedCues: CaptionCue[] = [];
    try {
      reader = await createLocalAudioReader(selectedMedia.src, selectedAsset?.sourcePath, sourceDuration, selectedAsset?.fileSizeBytes);
      const chunkSeconds = 30;
      const chunkCount = Math.ceil(sourceDuration / chunkSeconds);
      for (let index = 0; index < chunkCount; index++) {
        const offset = index * chunkSeconds;
        const duration = Math.min(chunkSeconds, sourceDuration - offset);
        const samples = await readPlaybackOrderedAudioSegment(
          reader, selectedMedia, sourceStart, sourceDuration, offset, duration,
        );
        if (samples.length < 16000 * 0.1) continue;
        const detected = detectSpeechIntervals(samples, reader.sampleRate, {
          thresholdDb, minimumSilenceSeconds, minimumSpeechSeconds: 0.16, speechPaddingSeconds: 0.1,
        });
        sourceSpeech.push(...detected.map((range) => ({ start: offset + range.start, end: offset + range.end })));

        if (mode === 'transcribe') {
          const result = await transcribeLocalWhisper(samples, reader.sampleRate, language, (progress: WhisperProgress) => {
            if (typeof progress.progress === 'number' && Number.isFinite(progress.progress)) {
              setTranscriptionMessage('Downloading local Whisper model · ' + Math.round(progress.progress) + '%');
            } else if (progress.status === 'initiate') setTranscriptionMessage('Downloading local Whisper model…');
          });
          const chunks = result.chunks.length ? result.chunks : result.text.trim()
            ? [{ text: result.text.trim(), timestamp: [0, duration] as [number, number] }]
            : [];
          for (const chunk of chunks) {
            const localStart = typeof chunk.timestamp[0] === 'number' ? chunk.timestamp[0] : 0;
            const localEnd = typeof chunk.timestamp[1] === 'number' ? chunk.timestamp[1] : duration;
            const sourceCueStart = Math.max(0, Math.min(sourceDuration, offset + localStart));
            const sourceCueEnd = Math.max(sourceCueStart + 0.12, Math.min(sourceDuration, offset + localEnd));
            if (!chunk.text.trim() || sourceCueEnd <= sourceCueStart) continue;
            const timelineStart = selectedMedia.start + sourceElapsedToTimelineOffset(selectedMedia, sourceCueStart);
            const timelineEnd = selectedMedia.start + sourceElapsedToTimelineOffset(selectedMedia, sourceCueEnd);
            generatedCues.push({
              id: 'local_whisper_' + Date.now().toString(36) + '_' + index + '_' + generatedCues.length,
              start: Number(timelineStart.toFixed(2)),
              end: Number(Math.max(timelineStart + 0.12, timelineEnd).toFixed(2)),
              text: chunk.text.trim(),
            });
          }
        }
        setSpeechProgress(Math.min(100, Math.round(((index + 1) / chunkCount) * 100)));
        setTranscriptionMessage((mode === 'transcribe' ? 'Transcribing' : 'Detecting speech') + ' · ' + (index + 1) + '/' + chunkCount + ' segments');
      }

      const mergedSource = mergeSpeechIntervals(sourceSpeech, 0.12, sourceDuration);
      const timelineSpeech = mergeSpeechIntervals(mergedSource.map((range) => ({
        start: sourceElapsedToTimelineOffset(selectedMedia, range.start),
        end: sourceElapsedToTimelineOffset(selectedMedia, range.end),
      })), 0.06, selectedMedia.duration);
      setSpeechRanges(timelineSpeech);

      if (mode === 'transcribe') {
        const uniqueCues = generatedCues.filter((cue) => cue.text.trim() && cue.end > cue.start)
          .sort((a, b) => a.start - b.start)
          .filter((cue, index, list) => {
            const previous = list[index - 1];
            return !previous || previous.text.toLocaleLowerCase() !== cue.text.toLocaleLowerCase() || cue.start >= previous.end - 0.08;
          });
        if (uniqueCues.length) {
          setSelectedPaperCueIds(uniqueCues.map((cue) => cue.id));
          onUpdateCaptions(captionClip.id, { cues: [...cp.cues, ...uniqueCues].sort((a, b) => a.start - b.start) });
          setTranscriptionMessage('Local Whisper generated ' + uniqueCues.length + ' subtitle cues. Speech regions are ready for review.');
        } else setTranscriptionMessage('No intelligible speech was detected. Try another language or lower the silence threshold.');
      } else {
        const speechSeconds = timelineSpeech.reduce((sum, range) => sum + range.end - range.start, 0);
        setTranscriptionMessage('Detected ' + timelineSpeech.length + ' speech regions · ' +
          Math.max(0, selectedMedia.duration - speechSeconds).toFixed(1) + 's of pauses can be removed.');
      }
    } catch (error) {
      setTranscriptionError(error instanceof Error ? error.message : 'Local speech analysis failed.');
    } finally {
      if (reader) await reader.close().catch(() => undefined);
      setTranscribing(false);
    }
  };

  const handleApplySpeechCuts = () => {
    if (!selectedMedia || speechRanges.length === 0) return;
    try {
      onApplySpeechCuts(selectedMedia.id, speechRanges);
      setTranscriptionMessage('Applied speech-based cuts to ' + selectedMedia.name + '.');
      setSpeechRanges([]);
    } catch (error) {
      setTranscriptionError(error instanceof Error ? error.message : 'Could not apply speech cuts.');
    }
  };

  const handleApplyPaperEdit = () => {
    if (!selectedMedia) return;
    const selectedCues = availablePaperEditCues.filter((cue) => selectedPaperCueIds.includes(cue.id));
    if (selectedCues.length === 0) return;
    try {
      onApplyPaperEdit(selectedMedia.id, selectedCues);
      setSelectedPaperCueIds([]);
      setTranscriptionMessage('Built a transcript Paper Edit from ' + selectedCues.length + ' selected lines.');
      setTranscriptionError('');
    } catch (error) {
      setTranscriptionError(error instanceof Error ? error.message : 'Could not build the Paper Edit.');
    }
  };

  const handleAddCue = () => {
    const start = Number(playheadTime.toFixed(2));
    const nextCue: CaptionCue = {
      id: `cue_${Date.now()}`,
      start,
      end: Number((start + 2.4).toFixed(2)),
      text: 'New studio caption line',
    };
    onUpdateCaptions(captionClip.id, { cues: [...cp.cues, nextCue] });
  };

  const handleInsertSampleCues = () => {
    const generated: CaptionCue[] = [
      { id: 'auto_1', start: 0.4, end: 2.8, text: 'Precision 3D Motion Graphics' },
      { id: 'auto_2', start: 3.0, end: 5.4, text: 'Multi-Track NLE & Speed Ramping' },
      { id: 'auto_3', start: 5.7, end: 8.8, text: 'DaVinci Color Wheels & Fairlight Mix' },
      { id: 'auto_4', start: 9.1, end: 12.6, text: 'Export Master up to 8K UHD' },
    ];
    onUpdateCaptions(captionClip.id, { cues: generated });
  };

  const handleExportSrt = () => {
    const srt = generateSrtSubtitles(cp.cues);
    const blob = new Blob([srt], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${captionClip.name.replace(/\s+/g, '_')}.srt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-2.5 p-1" data-testid="captions-panel">
      <div className="flex items-center justify-between gap-1">
        <div className="flex items-center gap-1.5">
          <Captions className="w-3.5 h-3.5 text-[#3B82F6]" />
          <span className="text-xs font-semibold text-[#E6E8EC]">
            Captions ({cp.cues.length})
          </span>
        </div>
        <button
          type="button"
          onClick={handleExportSrt}
          className="flex items-center gap-1 px-2 py-0.5 rounded bg-[#232730] hover:bg-[#2C313D] text-[10px] text-[#93C5FD]"
        >
          <Download className="w-3 h-3" />
          <span>Export .SRT</span>
        </button>
      </div>

      <div className="rounded-lg border border-[#304158] bg-[#111C2A] p-2.5 space-y-2" data-testid="local-whisper-speech-tools">
        <div className="flex items-center gap-1.5 text-[10px] font-semibold text-[#DCEBFF]">
          <AudioLines className="h-3.5 w-3.5 text-[#60A5FA]" />
          <span>Local Whisper · Speech &amp; Silence</span>
          <span className="ml-auto rounded bg-[#12352E] px-1.5 py-0.5 text-[8px] text-[#9DE5D1]">OFFLINE AI</span>
        </div>
        <select value={selectedMedia?.id ?? ''} onChange={(event) => { setSourceMediaId(event.target.value); setSpeechRanges([]); setSelectedPaperCueIds([]); setTranscriptionError(''); }}
          aria-label="Speech analysis source media" disabled={mediaClips.length === 0 || transcribing}
          className="w-full rounded border border-[#344255] bg-[#0B121C] px-2 py-1.5 text-[10px] text-white disabled:opacity-50">
          {mediaClips.length === 0 ? <option value="">Import audio/video first</option> : mediaClips.map((clip) =>
            <option key={clip.id} value={clip.id}>{clip.name} · {clip.kind}</option>
          )}
        </select>
        <div className="grid grid-cols-2 gap-1.5">
          <select value={language} onChange={(event) => setLanguage(event.target.value as WhisperLanguage)}
            aria-label="Whisper transcription language" disabled={transcribing}
            className="min-w-0 rounded border border-[#344255] bg-[#0B121C] px-2 py-1.5 text-[10px] text-white">
            <option value="auto">Auto Detect Language</option>{WHISPER_LANGUAGES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select>
          <label className="flex items-center justify-between rounded border border-[#344255] bg-[#0B121C] px-2 text-[9px] text-[#C7D6E8]">
            Pause {minimumSilenceSeconds.toFixed(2)}s
            <input type="range" min={0.25} max={1.5} step={0.05} value={minimumSilenceSeconds}
              onChange={(event) => setMinimumSilenceSeconds(Number(event.target.value))}
              aria-label="Minimum silence duration" disabled={transcribing} className="w-16 accent-blue-500" />
          </label>
        </div>
        <div className="flex items-center justify-between text-[9px] text-[#91A2B8]"><span>Audio threshold</span><span>{thresholdDb} dB</span></div>
        <input type="range" min={-60} max={-24} step={1} value={thresholdDb}
          onChange={(event) => setThresholdDb(Number(event.target.value))}
          aria-label="Silence detection threshold" disabled={transcribing} className="w-full accent-blue-500" />
        <div className="grid grid-cols-2 gap-1.5">
          <button type="button" onClick={() => void runLocalSpeechAnalysis('transcribe')} disabled={!selectedMedia || transcribing}
            className="flex items-center justify-center gap-1 rounded bg-[#24518A] px-2 py-2 text-[9px] font-semibold text-white hover:bg-[#2D65A8] disabled:cursor-not-allowed disabled:opacity-45">
            {transcribing ? <><Loader2 className="h-3 w-3 animate-spin" />Working…</> : <><Wand2 className="h-3 w-3" />Transcribe locally</>}
          </button>
          <button type="button" onClick={() => void runLocalSpeechAnalysis('silence')} disabled={!selectedMedia || transcribing}
            className="flex items-center justify-center gap-1 rounded bg-[#263B36] px-2 py-2 text-[9px] font-semibold text-[#BCE9D8] hover:bg-[#315349] disabled:cursor-not-allowed disabled:opacity-45">
            {transcribing ? <Loader2 className="h-3 w-3 animate-spin" /> : <AudioLines className="h-3 w-3" />}Detect speech
          </button>
        </div>
        {transcribing && <div className="h-1.5 overflow-hidden rounded bg-[#273342]"><div className="h-full rounded bg-[#3B82F6] transition-all" style={{ width: speechProgress + '%' }} /></div>}
        <p className="text-[8px] leading-4 text-[#788CA6]">Multilingual Whisper Tiny supports the full built-in language list, including Bengali, Arabic, Urdu and many more. First use downloads the model files; later runs use local cache. Desktop decodes 30-second FFmpeg chunks to limit RAM.</p>
        {speechRanges.length > 0 && (
          <div className="rounded border border-[#24564A] bg-[#101B19] p-2 space-y-1.5">
            <div className="text-[9px] text-[#9DE5D1]">{speechRanges.length} speech regions detected</div>
            <div className="max-h-24 space-y-0.5 overflow-y-auto">
              {speechRanges.slice(0, 20).map((range, index) => (
                <div key={index} className="flex justify-between text-[8px] font-mono text-[#A7B9B2]">
                  <span>Speech {index + 1}</span><span>{Math.floor(range.start / 60)}:{(range.start % 60).toFixed(1).padStart(4, '0')} → {Math.floor(range.end / 60)}:{(range.end % 60).toFixed(1).padStart(4, '0')}</span>
                </div>
              ))}
              {speechRanges.length > 20 && <div className="text-[8px] text-[#788CA6]">+{speechRanges.length - 20} more regions</div>}
            </div>
            <button type="button" onClick={handleApplySpeechCuts}
              className="flex w-full items-center justify-center gap-1 rounded bg-[#176B50] px-2 py-2 text-[9px] font-semibold text-white hover:bg-[#1A805F]">
              <Scissors className="h-3 w-3" />Apply Speech Cuts · Ripple Remove Silence
            </button>
          </div>
        )}
        {transcriptionMessage && <p role="status" className="text-[9px] leading-4 text-[#8FD7B2]">{transcriptionMessage}</p>}
        {transcriptionError && <p role="alert" className="text-[9px] leading-4 text-[#FCA5A5]">{transcriptionError}</p>}
      </div>

      <div className="rounded-lg border border-[#34465D] bg-[#111A27] p-2.5 space-y-2" data-testid="captions-paper-edit">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[10px] font-semibold text-[#DCEBFF]">
            <Scissors className="h-3.5 w-3.5 text-[#8BB9F0]" />
            <span>Transcript Paper Edit</span>
          </div>
          <span className="text-[8px] text-[#8DA3BF]">{availablePaperEditCues.length} source cues</span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <p className="text-[8px] leading-4 text-[#879BB5]">Choose lines to keep. Kinetix joins their source footage and ripple-closes the gaps.</p>
          <div className="flex shrink-0 items-center gap-1">
            <button type="button" onClick={() => setSelectedPaperCueIds(availablePaperEditCues.map((cue) => cue.id))}
              disabled={availablePaperEditCues.length === 0 || transcribing}
              className="rounded border border-[#344D6B] px-1.5 py-1 text-[8px] text-[#B9D6F5] disabled:opacity-40">All</button>
            <button type="button" onClick={() => setSelectedPaperCueIds([])}
              disabled={selectedPaperCueIds.length === 0}
              className="rounded border border-[#344255] px-1.5 py-1 text-[8px] text-[#9AAFC9] disabled:opacity-40">Clear</button>
          </div>
        </div>
        {availablePaperEditCues.length === 0 ? (
          <p className="rounded border border-dashed border-[#344255] px-2 py-3 text-center text-[9px] text-[#8193A9]">
            Transcribe locally or import an SRT to build a Paper Edit.
          </p>
        ) : (
          <div className="max-h-40 space-y-1 overflow-y-auto pr-1">
            {availablePaperEditCues.slice(0, 120).map((cue) => (
              <label key={cue.id} className="flex cursor-pointer items-start gap-1.5 rounded border border-[#29384B] bg-[#0D1520] px-2 py-1.5 hover:border-[#55769D]">
                <input type="checkbox" checked={selectedPaperCueIds.includes(cue.id)}
                  onChange={(event) => setSelectedPaperCueIds((current) => event.target.checked
                    ? Array.from(new Set([...current, cue.id]))
                    : current.filter((id) => id !== cue.id))}
                  className="mt-0.5 shrink-0 accent-[#60A5FA]" />
                <span className="min-w-0 flex-1 text-[9px] leading-4 text-[#D2DEEC]">{cue.text}</span>
                <span className="shrink-0 text-[8px] font-mono text-[#7894B5]">{cue.start.toFixed(1)}–{cue.end.toFixed(1)}s</span>
              </label>
            ))}
            {availablePaperEditCues.length > 120 && (
              <p className="text-[8px] text-[#8193A9]">Showing first 120 of {availablePaperEditCues.length} cues. Use Select All to include the full transcript.</p>
            )}
          </div>
        )}
        <button type="button" onClick={handleApplyPaperEdit}
          disabled={!selectedMedia || selectedPaperCueIds.length === 0 || transcribing}
          className="flex w-full items-center justify-center gap-1.5 rounded bg-[#28527E] px-2 py-2 text-[9px] font-semibold text-white hover:bg-[#34679A] disabled:cursor-not-allowed disabled:opacity-40">
          <Scissors className="h-3 w-3" />
          Build Paper Edit · {availablePaperEditCues.filter((cue) => selectedPaperCueIds.includes(cue.id)).length} lines
        </button>
      </div>

      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          onClick={handleAddCue}
          className="flex items-center justify-center gap-1 py-1.5 px-2 rounded bg-[#3B82F6] hover:bg-[#2563EB] text-[11px] font-medium text-white"
        >
          <Plus className="w-3 h-3" />
          <span>Add Cue</span>
        </button>
        <button
          type="button"
          onClick={handleInsertSampleCues}
          className="flex items-center justify-center gap-1 py-1.5 px-2 rounded bg-[#232730] hover:bg-[#2C313D] text-[11px] font-medium text-[#E6E8EC]"
        >
          <Sparkles className="w-3 h-3 text-[#F59E0B]" />
          <span>Sample Cues</span>
        </button>
      </div>

      {/* Caption Designer */}
      <div className="space-y-2 rounded-lg border border-[#303A49] bg-[#121923] p-2.5">
        <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[#A8BBD4]">Caption Style Presets</div>
        <div className="grid grid-cols-3 gap-1">
          {[
            { name: 'Classic', color: '#FFFFFF', highlightColor: '#FDE047', bgColor: 'rgba(0,0,0,0.72)', fontSize: 32, position: 'bottom' as const },
            { name: 'Creator', color: '#FFFFFF', highlightColor: '#FACC15', bgColor: 'rgba(15,23,42,0.92)', fontSize: 38, position: 'center' as const },
            { name: 'Cyan Pop', color: '#E0F2FE', highlightColor: '#22D3EE', bgColor: 'rgba(8,47,73,0.82)', fontSize: 36, position: 'bottom' as const },
          ].map((preset) => (
            <button key={preset.name} type="button"
              onClick={() => onUpdateCaptions(captionClip.id, {
                color: preset.color, highlightColor: preset.highlightColor, bgColor: preset.bgColor,
                fontSize: preset.fontSize, position: preset.position,
              })}
              className="rounded-md border border-[#344255] bg-[#0E141D] px-1.5 py-2 text-center hover:border-[#60A5FA]">
              <span className="mx-auto mb-1 block h-3 w-full rounded-sm" style={{ background: preset.bgColor, borderBottom: '3px solid ' + preset.highlightColor }} />
              <span className="block text-[9px] font-semibold text-[#DBE7F6]">{preset.name}</span>
            </button>
          ))}
        </div>
        <div className="grid grid-cols-1 gap-1.5">
          <RgbColorControl compact label="Caption Text Color" value={cp.color}
            onChange={(color) => onUpdateCaptions(captionClip.id, { color })} />
          <RgbColorControl compact label="Word Highlight Color" value={cp.highlightColor}
            onChange={(highlightColor) => onUpdateCaptions(captionClip.id, { highlightColor })} />
          <RgbColorControl compact label="Caption Backplate" value={cp.bgColor}
            onChange={(bgColor) => onUpdateCaptions(captionClip.id, { bgColor })} />
        </div>
      </div>

      {/* Style Row */}
      <div className="grid grid-cols-2 gap-2 bg-[#14161A] border border-[#262B34] rounded p-2">
        <div>
          <span className="text-[10px] text-[#8D95A5] block mb-0.5">
            Size ({cp.fontSize}px)
          </span>
          <input
            type="range"
            aria-label="Caption Font Size"
            min={18}
            max={54}
            value={cp.fontSize}
            onChange={(e) =>
              onUpdateCaptions(captionClip.id, { fontSize: Number(e.target.value) })
            }
            className="w-full studio-slider"
          />
        </div>
        <div>
          <span className="text-[10px] text-[#8D95A5] block mb-0.5">Position</span>
          <select
            aria-label="Caption Position"
            value={cp.position}
            onChange={(e) =>
              onUpdateCaptions(captionClip.id, {
                position: e.target.value as 'bottom' | 'center',
              })
            }
            className="w-full bg-[#111215] border border-[#2B303A] rounded px-1.5 py-0.5 text-[11px] text-[#E6E8EC]"
          >
            <option value="bottom">Bottom Third</option>
            <option value="center">Center Reel</option>
          </select>
        </div>
      </div>

      <p className="text-[9px] leading-4 text-[#7F8EA2]">Sample Cues inserts example timing only. Automatic speech-to-text transcription needs a separate speech recognition service.</p>

      {/* Cue List */}
      <div className="space-y-1.5">
        {cp.cues.map((cue) => (
          <div
            key={cue.id}
            className="bg-[#14161A] border border-[#262B34] rounded p-2 space-y-1.5"
          >
            <div className="flex items-center justify-between gap-1.5 text-[10px] font-mono-tabular text-[#8D95A5]">
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  step={0.1}
                  min={0}
                  aria-label={`Cue start ${cue.id}`}
                  value={cue.start}
                  onChange={(e) =>
                    onUpdateCaptions(captionClip.id, {
                      cues: cp.cues.map((c) =>
                        c.id === cue.id
                          ? { ...c, start: Math.max(0, Number(e.target.value)) }
                          : c
                      ),
                    })
                  }
                  className="w-12 bg-[#111215] border border-[#2B303A] rounded px-1 py-0.5 text-[#60A5FA]"
                />
                <span>→</span>
                <input
                  type="number"
                  step={0.1}
                  min={0}
                  aria-label={`Cue end ${cue.id}`}
                  value={cue.end}
                  onChange={(e) =>
                    onUpdateCaptions(captionClip.id, {
                      cues: cp.cues.map((c) =>
                        c.id === cue.id
                          ? { ...c, end: Math.max(c.start + 0.2, Number(e.target.value)) }
                          : c
                      ),
                    })
                  }
                  className="w-12 bg-[#111215] border border-[#2B303A] rounded px-1 py-0.5 text-[#60A5FA]"
                />
              </div>
              <button
                type="button"
                aria-label="Delete caption cue"
                onClick={() =>
                  onUpdateCaptions(captionClip.id, {
                    cues: cp.cues.filter((c) => c.id !== cue.id),
                  })
                }
                className="text-[#6E7685] hover:text-[#EF4444]"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
            <input
              type="text"
              aria-label="Caption cue text"
              value={cue.text}
              onChange={(e) =>
                onUpdateCaptions(captionClip.id, {
                  cues: cp.cues.map((c) =>
                    c.id === cue.id ? { ...c, text: e.target.value } : c
                  ),
                })
              }
              className="w-full bg-[#111215] border border-[#2B303A] rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-[#3B82F6]"
            />
          </div>
        ))}
      </div>
    </div>
  );
};

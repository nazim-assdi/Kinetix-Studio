import React, { useEffect, useState } from 'react';
import { Captions, Plus, Trash2, Download, Sparkles, Loader2, AlertCircle } from 'lucide-react';
import { CaptionCue, TimelineClip } from '../types/editor';
import { generateSrtSubtitles } from '../engine/scopes';

export interface CaptionAudioSource {
  id: string;
  name: string;
  src: string;
  mimeType?: string;
  start: number;
  sourceIn: number;
  duration: number;
  speed?: number;
}

interface CaptionsPanelProps {
  allClips: TimelineClip[];
  selectedClip: TimelineClip | null;
  playheadTime: number;
  audioSources: CaptionAudioSource[];
  onCreateCaptionClip: () => void;
  onUpdateCaptions: (
    clipId: string,
    patch: Partial<NonNullable<TimelineClip['captionProps']>>
  ) => void;
  onTranscribeAudio: (
    source: CaptionAudioSource,
    language: string
  ) => Promise<{ cues: CaptionCue[]; model: string }>;
}

export const CaptionsPanel: React.FC<CaptionsPanelProps> = ({
  allClips,
  selectedClip,
  playheadTime,
  audioSources,
  onCreateCaptionClip,
  onUpdateCaptions,
  onTranscribeAudio,
}) => {
  const [selectedAudioId, setSelectedAudioId] = useState(audioSources[0]?.id ?? '');
  const [language, setLanguage] = useState('auto');
  const [transcribing, setTranscribing] = useState(false);
  const [transcriptionError, setTranscriptionError] = useState<string | null>(null);
  const [transcriptionStatus, setTranscriptionStatus] = useState<string | null>(null);

  useEffect(() => {
    if (!audioSources.some((source) => source.id === selectedAudioId)) {
      setSelectedAudioId(audioSources[0]?.id ?? '');
    }
  }, [audioSources, selectedAudioId]);

  const captionClip =
    (selectedClip?.kind === 'caption' ? selectedClip : null) ??
    allClips.find((c) => c.kind === 'caption') ??
    null;
  const cp = captionClip?.captionProps ?? null;
  const selectedAudio = audioSources.find((source) => source.id === selectedAudioId) ?? null;

  const handleAddCue = () => {
    if (!captionClip || !cp) return;
    const start = Number(playheadTime.toFixed(2));
    const nextCue: CaptionCue = {
      id: 'cue_' + Date.now(),
      start,
      end: Number((start + 2.4).toFixed(2)),
      text: 'New caption line',
    };
    onUpdateCaptions(captionClip.id, { cues: [...cp.cues, nextCue] });
  };

  const handleTranscribe = async () => {
    if (!captionClip || !cp || !selectedAudio || transcribing) return;
    setTranscribing(true);
    setTranscriptionError(null);
    setTranscriptionStatus(null);
    try {
      const result = await onTranscribeAudio(selectedAudio, language);
      const speed = Math.max(0.1, selectedAudio.speed ?? 1);
      const sourceStart = selectedAudio.start - selectedAudio.sourceIn / speed;
      const sourceEnd = selectedAudio.start + selectedAudio.duration;
      const cues = result.cues.map((cue) => ({
        ...cue,
        start: Math.max(selectedAudio.start, sourceStart + cue.start / speed),
        end: Math.min(sourceEnd, sourceStart + cue.end / speed),
      })).filter((cue) => cue.end > cue.start && cue.text.trim().length > 0);
      if (!cues.length) {
        throw new Error('Transcription returned no speech cues inside this clip.');
      }
      onUpdateCaptions(captionClip.id, { cues });
      setTranscriptionStatus(cues.length + ' real timed cues · ' + result.model);
    } catch (error) {
      setTranscriptionError(error instanceof Error ? error.message : 'Transcription failed.');
    } finally {
      setTranscribing(false);
    }
  };

  const handleExportSrt = () => {
    if (!captionClip || !cp) return;
    const srt = generateSrtSubtitles(cp.cues);
    const blob = new Blob([srt], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = captionClip.name.replace(/\s+/g, '_') + '.srt';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-2.5 p-1" data-testid="captions-panel">
      <div className="flex items-center justify-between gap-1">
        <div className="flex items-center gap-1.5">
          <Captions className="w-3.5 h-3.5 text-[#3B82F6]" />
          <span className="text-xs font-semibold text-[#E6E8EC]">
            {cp ? 'Captions (' + cp.cues.length + ')' : 'Subtitles & Captions'}
          </span>
        </div>
        {cp && (
          <button
            type="button"
            onClick={handleExportSrt}
            disabled={cp.cues.length === 0}
            className="flex items-center gap-1 px-2 py-0.5 rounded bg-[#232730] hover:bg-[#2C313D] text-[10px] text-[#93C5FD] disabled:opacity-40"
          >
            <Download className="w-3 h-3" />
            <span>Export .SRT</span>
          </button>
        )}
      </div>

      {!captionClip || !cp ? (
        <div className="rounded border border-[#2B303A] bg-[#14161A] p-3 space-y-2">
          <p className="text-[11px] leading-relaxed text-[#8D95A5]">
            Create a caption track first. Then choose an audio clip and generate real word-timed subtitles.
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
      ) : (
        <>
          <div className="rounded border border-[#2B303A] bg-[#14161A] p-2.5 space-y-2">
            <div className="flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-[#F59E0B]" />
              <span className="text-[11px] font-semibold text-[#E6E8EC]">AI Speech-to-Text</span>
            </div>
            <select
              aria-label="Choose audio source for transcription"
              value={selectedAudioId}
              onChange={(event) => setSelectedAudioId(event.target.value)}
              disabled={transcribing || audioSources.length === 0}
              className="w-full min-w-0 rounded border border-[#303744] bg-[#11151B] px-2 py-1.5 text-[11px] text-[#E6E8EC] disabled:opacity-50"
            >
              {audioSources.length === 0 ? (
                <option value="">No audio clips in the timeline</option>
              ) : audioSources.map((source) => (
                <option key={source.id} value={source.id}>{source.name}</option>
              ))}
            </select>
            <div className="grid grid-cols-[1fr_auto] gap-1.5">
              <select
                aria-label="Transcription language"
                value={language}
                onChange={(event) => setLanguage(event.target.value)}
                disabled={transcribing}
                className="min-w-0 rounded border border-[#303744] bg-[#11151B] px-2 py-1.5 text-[11px] text-[#E6E8EC]"
              >
                <option value="auto">Auto-detect language</option>
                <option value="bn-BD">বাংলা (বাংলাদেশ)</option>
                <option value="en-US">English (US)</option>
                <option value="en-GB">English (UK)</option>
                <option value="hi-IN">Hindi</option>
                <option value="ar-EG">Arabic</option>
              </select>
              <button
                type="button"
                onClick={() => void handleTranscribe()}
                disabled={!selectedAudio || transcribing}
                className="flex items-center justify-center gap-1 rounded bg-[#245B54] px-2.5 py-1.5 text-[10px] font-semibold text-[#B8F4E9] hover:bg-[#2B756B] disabled:opacity-40"
              >
                {transcribing ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
                {transcribing ? 'Working' : 'Transcribe'}
              </button>
            </div>
            {transcriptionError && (
              <div className="flex items-start gap-1.5 rounded border border-[#6B3434] bg-[#29191B] p-2 text-[10px] leading-relaxed text-[#F3B7B7]">
                <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" />
                <span>{transcriptionError}</span>
              </div>
            )}
            {transcriptionStatus && (
              <p className="text-[10px] text-[#82D8C5]">{transcriptionStatus}</p>
            )}
            <p className="text-[9px] leading-relaxed text-[#727D8D]">
              Word timings come from Gemini 3.5 Transcribe. Audio is sent to the configured Gemini API; usage may be billable.
            </p>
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
              onClick={() => onUpdateCaptions(captionClip.id, { cues: [] })}
              disabled={cp.cues.length === 0}
              className="flex items-center justify-center gap-1 py-1.5 px-2 rounded bg-[#232730] hover:bg-[#2C313D] text-[11px] font-medium text-[#E6E8EC] disabled:opacity-40"
            >
              <Trash2 className="w-3 h-3" />
              <span>Clear Cues</span>
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2 bg-[#14161A] border border-[#262B34] rounded p-2">
            <div>
              <span className="text-[10px] text-[#8D95A5] block mb-0.5">Size ({cp.fontSize}px)</span>
              <input
                type="range" aria-label="Caption Font Size" min={18} max={54}
                value={cp.fontSize}
                onChange={(e) => onUpdateCaptions(captionClip.id, { fontSize: Number(e.target.value) })}
                className="w-full studio-slider"
              />
            </div>
            <div>
              <span className="text-[10px] text-[#8D95A5] block mb-0.5">Position</span>
              <select
                aria-label="Caption Position"
                value={cp.position}
                onChange={(e) => onUpdateCaptions(captionClip.id, { position: e.target.value as 'bottom' | 'center' })}
                className="w-full bg-[#111215] border border-[#2B303A] rounded px-1.5 py-0.5 text-[11px] text-[#E6E8EC]"
              >
                <option value="bottom">Bottom Third</option>
                <option value="center">Center Reel</option>
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            {cp.cues.map((cue) => (
              <div key={cue.id} className="bg-[#14161A] border border-[#262B34] rounded p-2 space-y-1.5">
                <div className="flex items-center justify-between gap-1.5 text-[10px] font-mono-tabular text-[#8D95A5]">
                  <div className="flex items-center gap-1">
                    <input
                      type="number" step={0.1} min={0} aria-label={'Cue start ' + cue.id} value={cue.start}
                      onChange={(e) => onUpdateCaptions(captionClip.id, {
                        cues: cp.cues.map((c) => c.id === cue.id ? { ...c, start: Math.max(0, Number(e.target.value)) } : c),
                      })}
                      className="w-12 bg-[#111215] border border-[#2B303A] rounded px-1 py-0.5 text-[#60A5FA]"
                    />
                    <span>→</span>
                    <input
                      type="number" step={0.1} min={0} aria-label={'Cue end ' + cue.id} value={cue.end}
                      onChange={(e) => onUpdateCaptions(captionClip.id, {
                        cues: cp.cues.map((c) => c.id === cue.id ? { ...c, end: Math.max(c.start + 0.2, Number(e.target.value)) } : c),
                      })}
                      className="w-12 bg-[#111215] border border-[#2B303A] rounded px-1 py-0.5 text-[#60A5FA]"
                    />
                  </div>
                  <button
                    type="button" aria-label="Delete caption cue"
                    onClick={() => onUpdateCaptions(captionClip.id, { cues: cp.cues.filter((c) => c.id !== cue.id) })}
                    className="text-[#6E7685] hover:text-[#EF4444]"
                  ><Trash2 className="w-3 h-3" /></button>
                </div>
                <input
                  type="text" aria-label="Caption cue text" value={cue.text}
                  onChange={(e) => onUpdateCaptions(captionClip.id, {
                    cues: cp.cues.map((c) => c.id === cue.id ? { ...c, text: e.target.value } : c),
                  })}
                  className="w-full bg-[#111215] border border-[#2B303A] rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-[#3B82F6]"
                />
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
};

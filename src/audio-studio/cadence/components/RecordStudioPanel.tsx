import { useEffect, useRef, useState } from 'react';
import {
  Circle,
  Download,
  Headphones,
  Mic,
  Play,
  Radio,
  RefreshCw,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import type {
  DawProject,
  RecordChannelMode,
  RecordedTake,
  RecordingConfig,
  RecordInputMode,
} from '../types/daw';
import { audioEngine } from '../engine/audioEngine';
import { encodeWavBuffer } from '../dsp/dynamicsAndMeters';
import { formatTimecode } from '../engine/timelineMath';

interface RecordStudioPanelProps {
  project: DawProject;
  selectedTrackId: string;
  isRecording: boolean;
  isMonitoring: boolean;
  countInLabel: string | null;
  playheadSec: number;
  config: RecordingConfig;
  takes: RecordedTake[];
  onSetIsMonitoring: (armed: boolean) => void;
  onChangeConfig: (patch: Partial<RecordingConfig>) => void;
  onSelectArmedTrack: (trackId: string) => void;
  onToggleRecord: () => Promise<void>;
  onNormalizeTakeClip: (trackId: string, clipId: string) => void;
  onDeleteTake: (take: RecordedTake) => void;
}

export function RecordStudioPanel({
  project,
  selectedTrackId,
  isRecording,
  isMonitoring,
  countInLabel,
  playheadSec,
  config,
  takes,
  onSetIsMonitoring,
  onChangeConfig,
  onSelectArmedTrack,
  onToggleRecord,
  onNormalizeTakeClip,
  onDeleteTake,
}: RecordStudioPanelProps) {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [monitorError, setMonitorError] = useState<string | null>(null);
  const [meterReadout, setMeterReadout] = useState({
    peakDbfs: -96,
    rmsDbfs: -96,
    clipped: false,
  });

  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const armedTrack =
    project.tracks.find((t) => t.recordArm) ??
    project.tracks.find((t) => t.id === selectedTrackId) ??
    project.tracks[0];

  const refreshDevices = async () => {
    const found = await audioEngine.enumerateAudioInputs();
    setDevices(found);
  };

  useEffect(() => {
    void refreshDevices();
  }, []);

  useEffect(() => {
    audioEngine.updateInputMonitorSettings(config);
  }, [config]);

  useEffect(() => {
    if (!isMonitoring || isRecording) return;
    let cancelled = false;
    audioEngine
      .startInputMonitor(project, config)
      .then(() => {
        if (!cancelled) setMonitorError(null);
      })
      .catch(() => {
        if (!cancelled) {
          onSetIsMonitoring(false);
          setMonitorError(
            'Microphone hardware permission unavailable or no mic connected. Switch to "Internal Studio Bus" to resample live DAW output.'
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [config.inputMode, config.deviceId]);

  // 60fps Live Input Waveform Oscilloscope & throttled dBFS meter
  useEffect(() => {
    const active = isMonitoring || isRecording;
    let rafId = 0;
    let lastTextMs = 0;
    const waveBuf = new Float32Array(1024);

    const draw = (now: number) => {
      const telemetry = active
        ? audioEngine.getInputMonitorTelemetry(waveBuf)
        : { peakLinear: 0, peakDbfs: -96, rmsDbfs: -96, clipped: false };

      if (now - lastTextMs > 90) {
        lastTextMs = now;
        setMeterReadout({
          peakDbfs: telemetry.peakDbfs,
          rmsDbfs: telemetry.rmsDbfs,
          clipped: telemetry.clipped,
        });
      }

      const canvas = canvasRef.current;
      if (canvas) {
        const w = canvas.clientWidth || 560;
        const h = canvas.clientHeight || 150;
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
          canvas.width = w * dpr;
          canvas.height = h * dpr;
        }
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.fillStyle = '#2D312A';
          ctx.fillRect(0, 0, w, h);

          // Center & +/- 6dB reference lines
          ctx.strokeStyle = 'rgba(255,255,255,0.07)';
          ctx.lineWidth = 1;
          [0.25, 0.5, 0.75].forEach((ratio) => {
            const y = h * ratio;
            ctx.beginPath();
            ctx.moveTo(0, y);
            ctx.lineTo(w, y);
            ctx.stroke();
          });

          if (active) {
            ctx.strokeStyle = isRecording ? '#F87171' : '#34D399';
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            const step = Math.max(1, Math.floor(waveBuf.length / w));
            for (let x = 0; x < w; x++) {
              const idx = Math.min(waveBuf.length - 1, x * step);
              const y = (0.5 - waveBuf[idx] * 0.45) * h;
              if (x === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            ctx.stroke();
          } else {
            ctx.strokeStyle = 'rgba(156,163,175,0.35)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(0, h / 2);
            ctx.lineTo(w, h / 2);
            ctx.stroke();
          }
        }
      }

      if (active) {
        rafId = requestAnimationFrame(draw);
      }
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [isMonitoring, isRecording]);

  const handleToggleArmMonitor = async () => {
    setMonitorError(null);
    if (isMonitoring) {
      if (!isRecording) {
        audioEngine.stopInputMonitor();
      }
      onSetIsMonitoring(false);
      return;
    }

    try {
      await audioEngine.startInputMonitor(project, config);
      await refreshDevices();
      onSetIsMonitoring(true);
    } catch {
      setMonitorError(
        'Microphone hardware permission unavailable or no mic connected. Switch to "Internal Studio Bus" to resample live DAW output.'
      );
      onSetIsMonitoring(false);
    }
  };

  const handleDownloadTake = (take: RecordedTake) => {
    const buf = audioEngine.getSourceBuffer(take.sourceId);
    if (!buf) return;
    const ch0 = buf.getChannelData(0);
    const ch1 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : ch0;
    const wav = encodeWavBuffer(
      [ch0, ch1],
      buf.sampleRate,
      project.master.bitDepth,
      project.master.dither,
      Boolean(project.master.ditherNoiseShaping)
    );
    const url = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = take.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const meterPct = Math.max(0, Math.min(100, ((meterReadout.peakDbfs + 60) / 60) * 100));

  return (
    <section
      aria-label="Audio Record Studio"
      className="flex-1 min-h-0 overflow-y-auto bg-[#0E1014] p-5"
    >
      <div className="max-w-7xl mx-auto space-y-5">
        {/* Top Console Status & Primary Transport */}
        <div className="studio-panel p-4 flex flex-wrap lg:flex-nowrap items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`w-9 h-9 rounded shrink-0 flex items-center justify-center border ${
                isRecording
                  ? 'bg-red-500/20 border-red-500/50 text-red-400'
                  : countInLabel
                  ? 'bg-amber-500/20 border-amber-500/50 text-[#F59E0B]'
                  : 'bg-[#191D26] border-white/[0.08] text-[#9CA3AF]'
              }`}
            >
              <Mic className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="font-display text-base font-bold text-[#F3F4F6] whitespace-nowrap">
                  Audio Record Studio
                </h1>
                <span
                  data-testid="record-status-label"
                  className={`font-mono text-[11px] font-semibold px-2 py-0.5 rounded border whitespace-nowrap ${
                    isRecording
                      ? 'bg-red-500/20 border-red-500/40 text-red-300'
                      : countInLabel
                      ? 'bg-amber-500/20 border-amber-500/40 text-amber-300'
                      : isMonitoring
                      ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                      : 'bg-[#0E1014] border-white/[0.08] text-[#9CA3AF]'
                  }`}
                >
                  {isRecording
                    ? 'RECORDING'
                    : countInLabel
                    ? countInLabel.toUpperCase()
                    : isMonitoring
                    ? 'INPUT ARMED'
                    : 'STANDBY'}
                </span>
              </div>
              <p className="text-xs text-[#9CA3AF] truncate">
                Direct capture · 24-bit / 48 kHz · timeline linked
              </p>
            </div>
          </div>

          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2.5 shrink-0">
            <div className="flex items-center gap-2">
              <label htmlFor="rec-target-track" className="text-xs text-[#9CA3AF]">
                Target Track
              </label>
              <select
                id="rec-target-track"
                value={armedTrack?.id ?? ''}
                onChange={(e) => onSelectArmedTrack(e.target.value)}
                className="bg-[#0E1014] border border-white/[0.1] rounded px-2.5 py-1.5 text-xs text-[#E6E8EC]"
              >
                {project.tracks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              aria-pressed={isMonitoring}
              onClick={() => void handleToggleArmMonitor()}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded border transition-colors ${
                isMonitoring
                  ? 'bg-emerald-500/20 border-emerald-500/45 text-emerald-300'
                  : 'bg-[#191D26] border-white/[0.08] text-[#D1D5DB] hover:border-emerald-500/40'
              }`}
            >
              <Radio className="w-3.5 h-3.5" />
              <span>{isMonitoring ? 'Input Armed' : 'Arm & Monitor'}</span>
            </button>

            <button
              type="button"
              onClick={() => void onToggleRecord()}
              className={`flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold rounded transition-colors ${
                isRecording || countInLabel
                  ? 'bg-red-500 text-white hover:bg-red-600'
                  : 'bg-[#F59E0B] text-[#0E1014] hover:bg-[#FBBF24]'
              }`}
            >
              {isRecording || countInLabel ? (
                <>
                  <Square className="w-3.5 h-3.5 fill-current" />
                  <span>{countInLabel ? 'Cancel Count-In' : 'Stop & Commit Take'}</span>
                </>
              ) : (
                <>
                  <Circle className="w-3.5 h-3.5 fill-current" />
                  <span>Start Recording</span>
                </>
              )}
            </button>
          </div>
        </div>

        {monitorError && (
          <div className="p-3 bg-amber-500/10 border border-amber-500/35 rounded text-xs text-amber-200">
            {monitorError}
          </div>
        )}

        {/* Main 2-Column Studio Console */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left: Hardware Input, Preamp & Timing (5 cols) */}
          <div className="lg:col-span-5 space-y-4">
            {/* Input Source & Device */}
            <div className="p-4 bg-[#13161D] border border-white/[0.08] rounded space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-sm font-semibold text-[#F3F4F6]">
                  Input Source & Routing
                </h2>
                <button
                  type="button"
                  onClick={() => void refreshDevices()}
                  className="flex items-center gap-1 px-2 py-1 text-[11px] bg-[#191D26] border border-white/[0.08] rounded text-[#9CA3AF] hover:text-white"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Scan Devices</span>
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2" role="group" aria-label="Recording Input Source">
                {(
                  [
                    { id: 'microphone', label: 'Live Microphone' },
                    { id: 'internal-bus', label: 'Internal Studio Bus' },
                  ] as const
                ).map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    aria-pressed={config.inputMode === mode.id}
                    onClick={() =>
                      onChangeConfig({ inputMode: mode.id as RecordInputMode })
                    }
                    className={`py-2 px-2.5 rounded border font-semibold transition-colors ${
                      config.inputMode === mode.id
                        ? 'bg-amber-500/20 border-amber-500/45 text-[#F59E0B]'
                        : 'bg-[#0E1014] border-white/[0.08] text-[#9CA3AF]'
                    }`}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>

              {config.inputMode === 'microphone' && (
                <div>
                  <label htmlFor="rec-device-select" className="block text-[#9CA3AF] mb-1">
                    Hardware Audio Input
                  </label>
                  <select
                    id="rec-device-select"
                    value={config.deviceId}
                    onChange={(e) => onChangeConfig({ deviceId: e.target.value })}
                    className="w-full bg-[#0E1014] border border-white/[0.1] rounded px-2.5 py-1.5 text-xs text-[#E6E8EC]"
                  >
                    <option value="">System Default Microphone / Interface</option>
                    {devices.map((d, idx) => (
                      <option key={d.deviceId || idx} value={d.deviceId}>
                        {d.label || `Audio Input ${idx + 1}`}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="rec-channel-mode" className="block text-[#9CA3AF] mb-1">
                    Channel Format
                  </label>
                  <select
                    id="rec-channel-mode"
                    value={config.channelMode}
                    onChange={(e) =>
                      onChangeConfig({ channelMode: e.target.value as RecordChannelMode })
                    }
                    className="w-full bg-[#0E1014] border border-white/[0.1] rounded px-2 py-1.5 text-xs text-[#E6E8EC]"
                  >
                    <option value="stereo">Stereo (1/2)</option>
                    <option value="mono-left">Mono (Ch 1 / Left)</option>
                    <option value="mono-right">Mono (Ch 2 / Right)</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="rec-hpf" className="block text-[#9CA3AF] mb-1">
                    Rumble HPF
                  </label>
                  <select
                    id="rec-hpf"
                    disabled={config.inputMode === 'internal-bus'}
                    value={config.hpfHz}
                    onChange={(e) =>
                      onChangeConfig({ hpfHz: Number(e.target.value) as 0 | 80 | 120 })
                    }
                    className="w-full bg-[#0E1014] border border-white/[0.1] rounded px-2 py-1.5 text-xs text-[#E6E8EC] disabled:opacity-45"
                  >
                    <option value={0}>Bypass (Full Range)</option>
                    <option value={80}>80 Hz Vocal Cut</option>
                    <option value={120}>120 Hz Steep Cut</option>
                  </select>
                </div>
              </div>

              <div>
                <div className="flex justify-between mb-1">
                  <label htmlFor="rec-preamp-gain" className="text-[#9CA3AF]">
                    Input Preamp Gain
                  </label>
                  <span className="font-mono text-[#F59E0B] tabular-nums">
                    {config.inputGainDb >= 0 ? `+${config.inputGainDb}` : config.inputGainDb} dB
                  </span>
                </div>
                <input
                  id="rec-preamp-gain"
                  type="range"
                  disabled={config.inputMode === 'internal-bus'}
                  min={-12}
                  max={24}
                  step={0.5}
                  value={config.inputGainDb}
                  onChange={(e) => onChangeConfig({ inputGainDb: Number(e.target.value) })}
                  className="studio-slider w-full disabled:opacity-45"
                />
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-white/[0.06]">
                <div className="flex items-center gap-2 text-[#D1D5DB]">
                  <Headphones className="w-3.5 h-3.5 text-[#9CA3AF]" />
                  <span>Direct Input Monitor (Headphones)</span>
                </div>
                <button
                  type="button"
                  disabled={config.inputMode === 'internal-bus'}
                  aria-pressed={config.monitorEnabled}
                  onClick={() => onChangeConfig({ monitorEnabled: !config.monitorEnabled })}
                  className={`px-2.5 py-1 rounded border text-[11px] font-semibold transition-colors disabled:opacity-40 ${
                    config.monitorEnabled && config.inputMode === 'microphone'
                      ? 'bg-sky-500/20 border-sky-500/45 text-sky-300'
                      : 'bg-[#0E1014] border-white/[0.1] text-[#9CA3AF]'
                  }`}
                >
                  {config.monitorEnabled ? 'Monitor On' : 'Monitor Off'}
                </button>
              </div>
            </div>

            {/* Count-In, Auto Punch & Latency Compensation */}
            <div className="p-4 bg-[#13161D] border border-white/[0.08] rounded space-y-3 text-xs">
              <h2 className="font-display text-sm font-semibold text-[#F3F4F6]">
                Pre-Roll, Punch & Sync Timing
              </h2>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="rec-countin" className="block text-[#9CA3AF] mb-1">
                    Count-In Pre-Roll
                  </label>
                  <select
                    id="rec-countin"
                    value={config.countInBars}
                    onChange={(e) =>
                      onChangeConfig({ countInBars: Number(e.target.value) as 0 | 1 | 2 })
                    }
                    className="w-full bg-[#0E1014] border border-white/[0.1] rounded px-2 py-1.5 text-xs text-[#E6E8EC]"
                  >
                    <option value={0}>Off (Immediate)</option>
                    <option value={1}>1 Bar ({project.timeSignatureNum} Beats)</option>
                    <option value={2}>2 Bars ({project.timeSignatureNum * 2} Beats)</option>
                  </select>
                </div>

                <div>
                  <div className="flex justify-between mb-1">
                    <label htmlFor="rec-latency" className="text-[#9CA3AF]">
                      Latency Offset
                    </label>
                    <span className="font-mono text-[#E6E8EC] tabular-nums">
                      {config.latencyCompMs} ms
                    </span>
                  </div>
                  <input
                    id="rec-latency"
                    type="range"
                    min={0}
                    max={80}
                    step={1}
                    value={config.latencyCompMs}
                    onChange={(e) => onChangeConfig({ latencyCompMs: Number(e.target.value) })}
                    className="studio-slider w-full mt-1"
                  />
                </div>
              </div>

              <div className="pt-2 border-t border-white/[0.06] space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[#D1D5DB] font-medium">
                    Auto Punch-In / Punch-Out Range
                  </span>
                  <button
                    type="button"
                    aria-pressed={config.punchEnabled}
                    onClick={() => onChangeConfig({ punchEnabled: !config.punchEnabled })}
                    className={`px-2.5 py-1 rounded border text-[11px] font-semibold transition-colors ${
                      config.punchEnabled
                        ? 'bg-amber-500/20 border-amber-500/45 text-[#F59E0B]'
                        : 'bg-[#0E1014] border-white/[0.1] text-[#9CA3AF]'
                    }`}
                  >
                    {config.punchEnabled ? 'Auto-Punch On' : 'Auto-Punch Off'}
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="rec-punch-in" className="block text-[11px] text-[#9CA3AF] mb-1">
                      Punch In (sec)
                    </label>
                    <input
                      id="rec-punch-in"
                      type="number"
                      min={0}
                      max={300}
                      step={0.5}
                      value={config.punchInSec}
                      onChange={(e) =>
                        onChangeConfig({ punchInSec: Math.max(0, Number(e.target.value)) })
                      }
                      className="w-full bg-[#0E1014] border border-white/[0.1] rounded px-2 py-1 font-mono text-xs tabular-nums"
                    />
                  </div>
                  <div>
                    <label htmlFor="rec-punch-out" className="block text-[11px] text-[#9CA3AF] mb-1">
                      Punch Out (sec)
                    </label>
                    <input
                      id="rec-punch-out"
                      type="number"
                      min={0.5}
                      max={300}
                      step={0.5}
                      value={config.punchOutSec}
                      onChange={(e) =>
                        onChangeConfig({
                          punchOutSec: Math.max(config.punchInSec + 0.5, Number(e.target.value)),
                        })
                      }
                      className="w-full bg-[#0E1014] border border-white/[0.1] rounded px-2 py-1 font-mono text-xs tabular-nums"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Right: Live Input Oscilloscope, dBFS Meter & Take Manager (7 cols) */}
          <div className="lg:col-span-7 space-y-4">
            {/* Live Oscilloscope + Peak/RMS Meter */}
            <div className="p-4 bg-[#13161D] border border-white/[0.08] rounded space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-sm font-semibold text-[#F3F4F6]">
                    Live Input Signal & Headroom Meter
                  </h2>
                  <p className="text-[11px] text-[#9CA3AF]">
                    Playhead: <span className="font-mono text-[#E6E8EC]">{formatTimecode(playheadSec)}</span> · Target:{' '}
                    <span className="text-[#F59E0B]">{armedTrack?.name}</span>
                  </p>
                </div>

                <div className="flex items-center gap-3 font-mono text-xs tabular-nums">
                  <span className="text-[#9CA3AF]">
                    RMS:{' '}
                    <span className="text-[#E6E8EC]">
                      {meterReadout.rmsDbfs <= -90 ? '-∞' : meterReadout.rmsDbfs.toFixed(1)} dBFS
                    </span>
                  </span>
                  <span className="text-[#9CA3AF]">
                    Peak:{' '}
                    <span
                      className={
                        meterReadout.clipped ? 'text-red-400 font-bold' : 'text-emerald-400'
                      }
                    >
                      {meterReadout.peakDbfs <= -90 ? '-∞' : meterReadout.peakDbfs.toFixed(1)} dBFS
                    </span>
                  </span>
                </div>
              </div>

              <canvas
                ref={canvasRef}
                data-testid="record-oscilloscope"
                className="w-full h-[148px] bg-[#090B0F] border border-white/[0.08] rounded block"
              />

              {/* Horizontal dBFS Peak Bar */}
              <div className="space-y-1">
                <div className="h-3 bg-[#090B0F] border border-white/[0.08] rounded overflow-hidden flex">
                  <div
                    className={`h-full transition-all duration-75 ${
                      meterReadout.clipped
                        ? 'bg-red-500'
                        : meterPct > 80
                        ? 'bg-amber-400'
                        : 'bg-emerald-500'
                    }`}
                    style={{ width: `${meterPct}%` }}
                  />
                </div>
                <div className="flex justify-between font-mono text-[10px] text-[#6B7280] tabular-nums">
                  <span>-60 dB</span>
                  <span>-36 dB</span>
                  <span>-18 dB</span>
                  <span>-6 dB</span>
                  <span className={meterReadout.clipped ? 'text-red-400 font-semibold' : ''}>
                    0 dBFS {meterReadout.clipped ? 'CLIP' : ''}
                  </span>
                </div>
              </div>
            </div>

            {/* Recorded Takes Manager */}
            <div className="p-4 bg-[#13161D] border border-white/[0.08] rounded space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="font-display text-sm font-semibold text-[#F3F4F6]">
                    Recorded Takes ({takes.length})
                  </h2>
                  <p className="text-[11px] text-[#9CA3AF]">
                    Takes are automatically placed onto the armed timeline track for non-destructive editing.
                  </p>
                </div>
              </div>

              {takes.length === 0 ? (
                <div className="p-6 bg-[#0E1014] border border-dashed border-white/[0.08] rounded text-center text-xs text-[#6B7280]">
                  No takes captured yet. Arm an input (Live Microphone or Internal Studio Bus) and press Start Recording.
                </div>
              ) : (
                <div className="space-y-2 max-h-[250px] overflow-y-auto">
                  {takes.map((take) => (
                    <div
                      key={take.id}
                      className="p-2.5 bg-[#0E1014] border border-white/[0.08] rounded flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-[#F3F4F6] truncate">
                          {take.name}
                        </div>
                        <div className="font-mono text-[11px] text-[#9CA3AF] tabular-nums">
                          {take.trackName} · {take.durationSec.toFixed(2)}s · Peak{' '}
                          {take.peakDbfs <= -90 ? '-∞' : `${take.peakDbfs.toFixed(1)} dBFS`} ·{' '}
                          {take.inputMode === 'internal-bus' ? 'Bus Resample' : 'Mic Input'}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => void audioEngine.auditionSourceBuffer(take.sourceId, project)}
                          className="flex items-center gap-1 px-2 py-1 bg-[#1B202A] border border-white/[0.08] rounded text-[#E6E8EC] hover:border-emerald-500/40 hover:text-emerald-300"
                        >
                          <Play className="w-3 h-3" />
                          <span>Audition</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onNormalizeTakeClip(take.trackId, take.clipId)}
                          className="flex items-center gap-1 px-2 py-1 bg-[#1B202A] border border-white/[0.08] rounded text-[#E6E8EC] hover:border-amber-500/40 hover:text-[#F59E0B]"
                        >
                          <Sparkles className="w-3 h-3" />
                          <span>Normalize</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadTake(take)}
                          aria-label={`Download ${take.name}`}
                          className="p-1.5 bg-[#1B202A] border border-white/[0.08] rounded text-[#9CA3AF] hover:text-white"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteTake(take)}
                          aria-label={`Delete ${take.name}`}
                          className="p-1.5 bg-[#1B202A] border border-white/[0.08] rounded text-red-400 hover:bg-red-500/15"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

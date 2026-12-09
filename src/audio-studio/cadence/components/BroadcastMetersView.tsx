import { useEffect, useRef } from 'react';
import type { MeterSnapshot, Track, VcaGroup } from '../types/daw';
import { audioEngine } from '../engine/audioEngine';

interface BroadcastMetersViewProps {
  tracks: Track[];
  vcaGroups: VcaGroup[];
  meters: MeterSnapshot;
  selectedTrackId: string;
  onSelectTrack: (id: string) => void;
  onUpdateTrack: (trackId: string, patch: Partial<Track>) => void;
}

export function BroadcastMetersView({
  tracks,
  vcaGroups,
  meters,
  selectedTrackId,
  onSelectTrack,
  onUpdateTrack,
}: BroadcastMetersViewProps) {
  const goniometerRef = useRef<HTMLCanvasElement | null>(null);
  const spectrogramRef = useRef<HTMLCanvasElement | null>(null);
  const specOffscreenRef = useRef<HTMLCanvasElement | null>(null);
  const waterfallRef = useRef<HTMLCanvasElement | null>(null);
  const waterfallHistoryRef = useRef<number[][]>([]);
  const frameCounterRef = useRef(0);

  useEffect(() => {
    let rafId = 0;
    const leftBuf = new Float32Array(1024);
    const rightBuf = new Float32Array(1024);
    const fftBuf = new Uint8Array(1024);

    const draw = () => {
      frameCounterRef.current += 1;
      const hasTime = audioEngine.getMasterTimeDomainStereo(leftBuf, rightBuf);
      const hasFft = audioEngine.getFftData(fftBuf);

      // 1. Goniometer (Lissajous M/S Vector Scope)
      const gCanvas = goniometerRef.current;
      if (gCanvas) {
        const w = gCanvas.clientWidth || 260;
        const h = gCanvas.clientHeight || 210;
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        if (gCanvas.width !== w * dpr || gCanvas.height !== h * dpr) {
          gCanvas.width = w * dpr;
          gCanvas.height = h * dpr;
        }
        const ctx = gCanvas.getContext('2d');
        if (ctx) {
          ctx.save();
          ctx.scale(dpr, dpr);
          ctx.fillStyle = '#090B0E';
          ctx.fillRect(0, 0, w, h);

          const cx = w / 2;
          const cy = h / 2;
          const r = Math.min(w, h) * 0.43;

          ctx.strokeStyle = 'rgba(255,255,255,0.08)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.moveTo(cx - r, cy);
          ctx.lineTo(cx + r, cy);
          ctx.moveTo(cx, cy - r);
          ctx.lineTo(cx, cy + r);
          ctx.moveTo(cx - r * 0.707, cy - r * 0.707);
          ctx.lineTo(cx + r * 0.707, cy + r * 0.707);
          ctx.moveTo(cx + r * 0.707, cy - r * 0.707);
          ctx.lineTo(cx - r * 0.707, cy + r * 0.707);
          ctx.stroke();

          ctx.fillStyle = '#6B7280';
          ctx.font = '10px "JetBrains Mono", monospace';
          ctx.fillText('M (+)', cx + 4, cy - r + 10);
          ctx.fillText('L', cx - r * 0.76, cy - r * 0.72);
          ctx.fillText('R', cx + r * 0.68, cy - r * 0.72);

          if (hasTime) {
            ctx.fillStyle = 'rgba(56, 189, 248, 0.78)';
            for (let i = 0; i < leftBuf.length; i += 4) {
              const l = leftBuf[i];
              const rSample = rightBuf[i];
              const side = (l - rSample) * 0.707;
              const mid = (l + rSample) * 0.707;
              const x = cx - side * r * 1.45;
              const y = cy - mid * r * 1.45;
              ctx.fillRect(x, y, 2, 2);
            }
          } else {
            ctx.fillStyle = '#4B5563';
            ctx.fillText('Press Play for live phase vector scope', 16, h - 10);
          }
          ctx.restore();
        }
      }

      // 2. High-Resolution Scrolling Spectrogram (Incremental 1-column blit)
      const sCanvas = spectrogramRef.current;
      if (sCanvas) {
        const w = sCanvas.clientWidth || 320;
        const h = sCanvas.clientHeight || 210;
        if (sCanvas.width !== w || sCanvas.height !== h) {
          sCanvas.width = w;
          sCanvas.height = h;
        }
        if (!specOffscreenRef.current) {
          specOffscreenRef.current = document.createElement('canvas');
        }
        const off = specOffscreenRef.current;
        if (off.width !== w || off.height !== h) {
          off.width = w;
          off.height = h;
          const octx = off.getContext('2d');
          if (octx) {
            octx.fillStyle = '#090B0E';
            octx.fillRect(0, 0, w, h);
          }
        }
        const ctx = sCanvas.getContext('2d');
        const octx = off.getContext('2d');
        if (ctx && octx) {
          if (hasFft) {
            const colW = 3;
            octx.drawImage(off, -colW, 0);
            octx.fillStyle = '#090B0E';
            octx.fillRect(w - colW, 0, colW, h);
            const rows = 48;
            const rowH = h / rows;
            for (let rIdx = 0; rIdx < rows; rIdx++) {
              const bin = Math.min(fftBuf.length - 1, Math.floor(Math.pow(rIdx / rows, 1.8) * 140));
              const amp = fftBuf[bin] / 255;
              if (amp < 0.04) continue;
              const hue = 210 - amp * 175;
              octx.fillStyle = `hsla(${hue}, 88%, ${24 + amp * 42}%, 0.94)`;
              octx.fillRect(w - colW, h - (rIdx + 1) * rowH, colW, Math.ceil(rowH));
            }
            ctx.drawImage(off, 0, 0);
          } else {
            ctx.fillStyle = '#090B0E';
            ctx.fillRect(0, 0, w, h);
            ctx.fillStyle = '#4B5563';
            ctx.font = '10px "JetBrains Mono", monospace';
            ctx.fillText('20Hz - 20kHz Time-Frequency Spectrogram', 12, h - 10);
          }
        }
      }

      // 3. 3D Waterfall Frequency Analyzer
      const wCanvas = waterfallRef.current;
      if (wCanvas) {
        const w = wCanvas.clientWidth || 320;
        const h = wCanvas.clientHeight || 220;
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        if (wCanvas.width !== w * dpr || wCanvas.height !== h * dpr) {
          wCanvas.width = w * dpr;
          wCanvas.height = h * dpr;
        }
        const ctx = wCanvas.getContext('2d');
        if (ctx) {
          ctx.save();
          ctx.scale(dpr, dpr);
          ctx.fillStyle = '#090B0E';
          ctx.fillRect(0, 0, w, h);

          if (hasFft) {
            const bins: number[] = [];
            for (let i = 0; i < 40; i++) {
              const idx = Math.min(fftBuf.length - 1, Math.floor(Math.pow(i / 40, 1.7) * 260));
              bins.push(fftBuf[idx] / 255);
            }
            waterfallHistoryRef.current.unshift(bins);
            if (waterfallHistoryRef.current.length > 16) waterfallHistoryRef.current.pop();
          }

          const slices = waterfallHistoryRef.current;
          if (slices.length > 0) {
            for (let s = slices.length - 1; s >= 0; s--) {
              const row = slices[s];
              const depth = s / 16;
              const yBase = h - 24 - s * 9.5;
              const xOffset = s * 4.5;
              const usableW = w - 90;

              ctx.beginPath();
              for (let i = 0; i < row.length; i++) {
                const x = 16 + xOffset + (i / (row.length - 1)) * usableW;
                const y = yBase - row[i] * 78;
                if (i === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
              }
              ctx.strokeStyle =
                s === 0
                  ? '#F59E0B'
                  : `rgba(56, 189, 248, ${Math.max(0.12, 0.72 - depth * 0.65)})`;
              ctx.lineWidth = s === 0 ? 1.8 : 1.1;
              ctx.stroke();
            }
          } else {
            ctx.fillStyle = '#4B5563';
            ctx.font = '10px "JetBrains Mono", monospace';
            ctx.fillText('3D Waterfall Spectrum (Isometric FFT)', 12, h - 10);
          }
          ctx.restore();
        }
      }

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const selectedTrack = tracks.find((t) => t.id === selectedTrackId) ?? tracks[0];

  return (
    <div className="flex-1 overflow-y-auto p-5 space-y-5 bg-[#0E1014]">
      {/* ITU-R BS.1770-4 Loudness Telemetry Strip */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3 font-mono text-xs tabular-nums">
        <div className="p-3 bg-[#13161D] border border-white/[0.08] rounded">
          <div className="text-[11px] text-[#9CA3AF]">Momentary (400ms)</div>
          <div className="text-base font-semibold text-[#F3F4F6] mt-0.5">
            {meters.lufsMomentary <= -69 ? '-∞' : meters.lufsMomentary.toFixed(1)} LUFS
          </div>
        </div>
        <div className="p-3 bg-[#13161D] border border-white/[0.08] rounded">
          <div className="text-[11px] text-[#9CA3AF]">Short-Term (3s)</div>
          <div className="text-base font-semibold text-sky-400 mt-0.5">
            {meters.lufsShortTerm <= -69 ? '-∞' : meters.lufsShortTerm.toFixed(1)} LUFS
          </div>
        </div>
        <div className="p-3 bg-[#13161D] border border-white/[0.08] rounded">
          <div className="text-[11px] text-[#9CA3AF]">Integrated (Program)</div>
          <div className="text-base font-semibold text-amber-400 mt-0.5">
            {meters.lufsIntegrated <= -69 ? '-∞' : meters.lufsIntegrated.toFixed(1)} LUFS
          </div>
        </div>
        <div className="p-3 bg-[#13161D] border border-white/[0.08] rounded">
          <div className="text-[11px] text-[#9CA3AF]">True Peak (4× windowed-sinc)</div>
          <div
            className={`text-base font-semibold mt-0.5 ${
              meters.masterTruePeakDb > -1.0 ? 'text-red-400' : 'text-emerald-400'
            }`}
          >
            {meters.masterTruePeakDb <= -90 ? '-∞' : meters.masterTruePeakDb.toFixed(2)} dBTP
          </div>
        </div>
        <div className="p-3 bg-[#13161D] border border-white/[0.08] rounded">
          <div className="text-[11px] text-[#9CA3AF]">Phase Correlation</div>
          <div
            className={`text-base font-semibold mt-0.5 ${
              meters.phaseCorrelation < 0 ? 'text-red-400' : 'text-emerald-400'
            }`}
          >
            {meters.phaseCorrelation.toFixed(2)}
          </div>
        </div>
      </div>

      {/* Real-Time Visualizers: Goniometer, Spectrogram, 3D Waterfall */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="p-3.5 bg-[#13161D] border border-white/[0.08] rounded space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-[#F3F4F6]">Stereo Goniometer</span>
            <span className="font-mono text-[10px] text-[#9CA3AF]">M / S Phase Scope</span>
          </div>
          <canvas
            ref={goniometerRef}
            data-testid="goniometer-canvas"
            className="w-full h-[210px] rounded border border-white/[0.06] block"
          />
        </div>

        <div className="p-3.5 bg-[#13161D] border border-white/[0.08] rounded space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-[#F3F4F6]">High-Res Spectrogram</span>
            <span className="font-mono text-[10px] text-[#9CA3AF]">20 Hz – 20 kHz</span>
          </div>
          <canvas
            ref={spectrogramRef}
            data-testid="spectrogram-canvas"
            className="w-full h-[210px] rounded border border-white/[0.06] block"
          />
        </div>

        <div className="p-3.5 bg-[#13161D] border border-white/[0.08] rounded space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-[#F3F4F6]">3D Waterfall Analyzer</span>
            <span className="font-mono text-[10px] text-[#9CA3AF]">Cascading FFT</span>
          </div>
          <canvas
            ref={waterfallRef}
            data-testid="waterfall-canvas"
            className="w-full h-[210px] rounded border border-white/[0.06] block"
          />
        </div>
      </div>

      {/* Surround 5.1/7.1 Panner & VCA / Bus Routing Matrix */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 p-4 bg-[#13161D] border border-white/[0.08] rounded space-y-3">
          <h3 className="font-display text-sm font-semibold text-[#F3F4F6]">
            Bus Matrix & VCA Group Assignment
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-white/[0.08] text-[#9CA3AF]">
                <tr>
                  <th className="py-2 pr-3 font-medium">Channel</th>
                  <th className="py-2 px-3 font-medium">Sub-Mix / Output Bus</th>
                  <th className="py-2 px-3 font-medium">VCA Master</th>
                  <th className="py-2 pl-3 font-medium">Fader / Pan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {tracks.map((trk) => (
                  <tr
                    key={trk.id}
                    onClick={() => onSelectTrack(trk.id)}
                    className={`cursor-pointer ${
                      trk.id === selectedTrack?.id ? 'bg-white/[0.03]' : ''
                    }`}
                  >
                    <td className="py-2 pr-3 font-semibold text-[#F3F4F6]">
                      <span className="inline-flex items-center gap-2">
                        <span
                          className="w-2 h-2 rounded-xs"
                          style={{ backgroundColor: trk.color }}
                        />
                        {trk.name}
                      </span>
                    </td>
                    <td className="py-2 px-3">
                      <select
                        aria-label={`Bus Route ${trk.name}`}
                        value={trk.busRoute ?? 'master'}
                        onChange={(e) =>
                          onUpdateTrack(trk.id, {
                            busRoute: e.target.value as Track['busRoute'],
                          })
                        }
                        className="bg-[#0E1014] border border-white/[0.1] rounded px-2 py-1 text-xs text-[#E6E8EC]"
                      >
                        <option value="master">Master Stereo</option>
                        <option value="bus-a">Bus A · Rhythm</option>
                        <option value="bus-b">Bus B · Music</option>
                        <option value="surround-5.1">5.1 / 7.1 Surround</option>
                      </select>
                    </td>
                    <td className="py-2 px-3">
                      <select
                        aria-label={`VCA Group ${trk.name}`}
                        value={trk.vcaGroupId ?? ''}
                        onChange={(e) =>
                          onUpdateTrack(trk.id, {
                            vcaGroupId: e.target.value || null,
                          })
                        }
                        className="bg-[#0E1014] border border-white/[0.1] rounded px-2 py-1 text-xs text-[#E6E8EC]"
                      >
                        <option value="">None</option>
                        {vcaGroups.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.name}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-2 pl-3 font-mono text-[#9CA3AF] tabular-nums">
                      {trk.volumeDb.toFixed(1)} dB · {trk.pan === 0 ? 'C' : trk.pan.toFixed(2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* 5.1 / 7.1 Surround X/Y Panner Pad */}
        {selectedTrack && (
          <div className="p-4 bg-[#13161D] border border-white/[0.08] rounded space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-semibold text-[#F3F4F6]">
                5.1 / 7.1 Surround Panner
              </h3>
              <span className="text-[11px] font-mono text-amber-400 truncate max-w-[120px]">
                {selectedTrack.name}
              </span>
            </div>

            <div className="flex justify-center">
              <div
                role="application"
                aria-label="5.1 Surround X Y Pad"
                onPointerDown={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const x = Math.max(-1, Math.min(1, ((e.clientX - rect.left) / rect.width) * 2 - 1));
                  const y = Math.max(-1, Math.min(1, 1 - ((e.clientY - rect.top) / rect.height) * 2));
                  onUpdateTrack(selectedTrack.id, {
                    pan: Number(x.toFixed(2)),
                    surroundPanY: Number(y.toFixed(2)),
                  });
                }}
                className="w-44 h-44 bg-[#090B0E] border border-white/[0.12] rounded relative cursor-crosshair select-none"
              >
                <div className="absolute inset-x-0 top-1/2 h-px bg-white/[0.08]" />
                <div className="absolute inset-y-0 left-1/2 w-px bg-white/[0.08]" />
                <span className="absolute top-1 left-1.5 text-[9px] font-mono text-[#6B7280]">L</span>
                <span className="absolute top-1 left-1/2 -translate-x-1/2 text-[9px] font-mono text-[#6B7280]">C</span>
                <span className="absolute top-1 right-1.5 text-[9px] font-mono text-[#6B7280]">R</span>
                <span className="absolute bottom-1 left-1.5 text-[9px] font-mono text-[#6B7280]">Ls</span>
                <span className="absolute bottom-1 right-1.5 text-[9px] font-mono text-[#6B7280]">Rs</span>

                <div
                  style={{
                    left: `${((selectedTrack.pan + 1) / 2) * 100}%`,
                    top: `${((1 - (selectedTrack.surroundPanY ?? 0.5)) / 2) * 100}%`,
                  }}
                  className="absolute -translate-x-1/2 -translate-y-1/2 w-3.5 h-3.5 rounded-full bg-[#F59E0B] border-2 border-[#090B0E]"
                />
              </div>
            </div>

            <div className="flex justify-between text-[11px] font-mono text-[#9CA3AF] tabular-nums">
              <span>X (L/R): {selectedTrack.pan.toFixed(2)}</span>
              <span>Y (Rear/Front): {(selectedTrack.surroundPanY ?? 0.5).toFixed(2)}</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

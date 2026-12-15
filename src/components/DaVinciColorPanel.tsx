import React, { useEffect, useMemo, useRef, useState } from 'react';
import { RotateCcw, Palette, Upload, Pipette, Camera, Eye, EyeOff, SlidersHorizontal, Star } from 'lucide-react';
import type { ColorWheelChannel, ColorWheelGrade, HslSecondaryGrade, LumetriRgbCurves, LumetriSecondaryCurves, TimelineClip } from '../types/editor';
import { DEFAULT_COLOR_GRADE } from '../data/megaCatalog';
import { COLOR_PALETTES } from '../data/colorPalettes';
import { VideoScopesPanel } from './VideoScopesPanel';
import { parseCubeLut } from '../engine/lut';
import { createDefaultColorNodeGraph, updateColorNode, updateColorNodeGrade } from '../engine/colorGraph';
import { ColorNodeGraphEditor } from './ColorNodeGraphEditor';
import type { ColorNodeGraph } from '../types/editor';

interface DaVinciColorPanelProps {
  selectedClip: TimelineClip | null;
  playheadTime?: number;
  scopeRefreshKey?: string;
  onUpdateColorGrade: (clipId: string, grade: ColorWheelGrade) => void;
  onUpdateColorGraph: (clipId: string, graph: ColorNodeGraph, recordHistory?: boolean) => void;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function clampColorUnit(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function wheelChannelToHex(channel: ColorWheelChannel): string {
  const toHex = (value: number) => clampColorUnit((clamp(value, -1, 1) + 1) * 127.5).toString(16).padStart(2, '0');
  return `#${toHex(channel.r)}${toHex(channel.g)}${toHex(channel.b)}`;
}

function hexToWheelChannel(hex: string): ColorWheelChannel {
  const value = hex.replace('#', '');
  const red = parseInt(value.slice(0, 2), 16);
  const green = parseInt(value.slice(2, 4), 16);
  const blue = parseInt(value.slice(4, 6), 16);
  return {
    r: Number(((red - 127.5) / 127.5).toFixed(3)),
    g: Number(((green - 127.5) / 127.5).toFixed(3)),
    b: Number(((blue - 127.5) / 127.5).toFixed(3)),
    luma: 0,
  };
}

function hueSaturationToHex(hue: number, saturation: number): string {
  const h = ((hue % 360) + 360) % 360;
  const s = clamp(saturation, 0, 1);
  const x = s * (1 - Math.abs((h / 60) % 2 - 1));
  const rgb: [number, number, number] = h < 60 ? [s, x, 0]
    : h < 120 ? [x, s, 0]
    : h < 180 ? [0, s, x]
    : h < 240 ? [0, x, s]
    : h < 300 ? [x, 0, s]
    : [s, 0, x];
  const offset = 0.5 - s / 2;
  return '#' + rgb.map((value) =>
    clampColorUnit((value + offset) * 255).toString(16).padStart(2, '0')
  ).join('');
}

function hexToRgb(hex: string): [number, number, number] {
  const value = hex.replace('#', '');
  return [
    parseInt(value.slice(0, 2), 16),
    parseInt(value.slice(2, 4), 16),
    parseInt(value.slice(4, 6), 16),
  ];
}

function hexToHue(hex: string): number {
  const [r8, g8, b8] = hexToRgb(hex);
  const r = r8 / 255, g = g8 / 255, b = b8 / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), delta = max - min;
  if (delta === 0) return 0;
  let hue = 0;
  if (max === r) hue = ((g - b) / delta) % 6;
  else if (max === g) hue = (b - r) / delta + 2;
  else hue = (r - g) / delta + 4;
  return Math.round((hue * 60 + 360) % 360);
}

function hueToHex(hue: number): string {
  const h = ((hue % 360) + 360) % 360;
  const chroma = 1;
  const x = chroma * (1 - Math.abs((h / 60) % 2 - 1));
  const [r, g, b] = h < 60 ? [chroma, x, 0]
    : h < 120 ? [x, chroma, 0]
    : h < 180 ? [0, chroma, x]
    : h < 240 ? [0, x, chroma]
    : h < 300 ? [x, 0, chroma]
    : [chroma, 0, x];
  return `#${[r, g, b].map((channel) => clampColorUnit(channel * 255).toString(16).padStart(2, '0')).join('')}`;
}

interface ColorWheelControlProps {
  label: string;
  channel: ColorWheelChannel;
  onChange: (next: ColorWheelChannel) => void;
}

const ColorWheelControl: React.FC<ColorWheelControlProps> = ({ label, channel, onChange }) => {
  const wheelRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const wheelHex = wheelChannelToHex(channel);
  const wheelHue = hexToHue(wheelHex);
  const [wheelR, wheelG, wheelB] = hexToRgb(wheelHex);
  const wheelMax = Math.max(wheelR, wheelG, wheelB) / 255;
  const wheelMin = Math.min(wheelR, wheelG, wheelB) / 255;
  const wheelLightness = (wheelMax + wheelMin) / 2;
  const wheelDelta = wheelMax - wheelMin;
  const wheelSaturation = wheelDelta <= 0.0001
    ? 0
    : wheelDelta / Math.max(0.0001, 1 - Math.abs(2 * wheelLightness - 1));
  const wheelAngle = ((wheelHue - 90) * Math.PI) / 180;
  const puckX = Math.cos(wheelAngle) * wheelSaturation;
  const puckY = Math.sin(wheelAngle) * wheelSaturation;
  const updateFromPointer = (clientX: number, clientY: number) => {
    const element = wheelRef.current;
    if (!element) return;
    const rect = element.getBoundingClientRect();
    const radius = rect.width / 2;
    let dx = (clientX - (rect.left + radius)) / radius;
    let dy = (clientY - (rect.top + radius)) / radius;
    const distance = Math.hypot(dx, dy);
    if (distance > 0.85) { dx = dx / distance * 0.85; dy = dy / distance * 0.85; }
    const angle = Math.atan2(dy, dx);
    // The conic wheel starts red at the top and advances clockwise.
    const hue = ((angle * 180 / Math.PI) + 90 + 360) % 360;
    const saturation = Math.min(1, Math.hypot(dx, dy) / 0.85);
    const [red, green, blue] = hexToRgb(hueSaturationToHex(hue, saturation));
    onChange({
      ...channel,
      r: Number((red / 127.5 - 1).toFixed(3)),
      g: Number((green / 127.5 - 1).toFixed(3)),
      b: Number((blue / 127.5 - 1).toFixed(3)),
    });
  };

  return (
    <div className="flex min-w-0 flex-col items-center gap-1.5 rounded border border-[#262B34] bg-[#14161A] p-2">
      <div className="flex w-full items-center justify-between text-[10px]">
        <span className="font-semibold text-[#E6E8EC]">{label}</span>
        <div className="flex items-center gap-1">
          <label title={`Choose ${label.toLowerCase()} tint`} className="relative h-5 w-6 cursor-pointer overflow-hidden rounded border border-[#4B5563]">
            <input type="color" aria-label={`Choose ${label} color`} value={wheelChannelToHex(channel)}
              onChange={(event) => onChange({ ...channel, ...hexToWheelChannel(event.target.value), luma: channel.luma })}
              className="absolute -inset-2 h-9 w-10 cursor-pointer border-0 bg-transparent p-0" />
          </label>
          <button type="button" onClick={() => onChange({ r: 0, g: 0, b: 0, luma: 0 })} title={`Reset ${label}`} className="text-[#7E8594] hover:text-white">
            <RotateCcw className="h-2.5 w-2.5" />
          </button>
        </div>
      </div>
      <div ref={wheelRef} role="slider" aria-label={`${label} Color Wheel`} tabIndex={0}
        onPointerDown={(event) => { setDragging(true); event.currentTarget.setPointerCapture(event.pointerId); updateFromPointer(event.clientX, event.clientY); }}
        onPointerMove={(event) => { if (dragging) updateFromPointer(event.clientX, event.clientY); }}
        onPointerUp={(event) => { if (dragging) { setDragging(false); if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); } }}
        onPointerCancel={() => setDragging(false)}
        style={{ background: 'conic-gradient(#ef4444, #eab308, #22c55e, #06b6d4, #3b82f6, #a855f7, #ef4444)' }}
        className="relative h-[5.4rem] w-[5.4rem] cursor-crosshair rounded-full border border-[#46505F] shadow-inner ring-1 ring-white/5">
        <div className="pointer-events-none absolute inset-0 rounded-full" style={{ background: 'radial-gradient(circle, rgba(24,26,31,0.92) 10%, rgba(24,26,31,0.35) 68%, rgba(24,26,31,0.08) 100%)' }} />
        <div className="pointer-events-none absolute h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[#111215] bg-white shadow-[0_0_0_2px_rgba(255,255,255,0.2)]"
          style={{ left: `${50 + puckX * 42}%`, top: `${50 + puckY * 42}%` }} />
      </div>
      <div className="grid w-full grid-cols-3 gap-1">
        {(['r', 'g', 'b'] as const).map((key) => (
          <label key={key} className="block min-w-0">
            <span className="mb-0.5 block text-[9px] uppercase text-[#8D95A5]">{key}</span>
            <input type="number" aria-label={`${label} ${key.toUpperCase()} value`} min={-1} max={1} step={0.01}
              value={Number(channel[key].toFixed(2))}
              onChange={(event) => { const value = Number(event.target.value); if (Number.isFinite(value)) onChange({ ...channel, [key]: clamp(value, -1, 1) }); }}
              className="w-full min-w-0 rounded border border-[#2B303A] bg-[#0E1013] px-1 py-1 font-mono text-[10px] text-[#E6E8EC]" />
          </label>
        ))}
      </div>
      <div className="w-full space-y-0.5">
        <div className="flex justify-between font-mono text-[9px] text-[#8D95A5]"><span>Luma</span><span>{channel.luma > 0 ? `+${channel.luma}` : channel.luma}</span></div>
        <input type="range" aria-label={`${label} Luma`} min={-60} max={60} value={channel.luma}
          onChange={(event) => onChange({ ...channel, luma: Number(event.target.value) })} className="studio-slider w-full" />
      </div>
    </div>
  );
};

interface GradeSliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  disabled?: boolean;
  onChange: (value: number) => void;
}

const GradeSlider: React.FC<GradeSliderProps> = ({ label, value, min, max, step = 1, disabled, onChange }) => (
  <label className="block min-w-0 text-[10px] text-[#9BA1AD]">
    <span className="mb-1 flex items-center justify-between gap-2">
      <span className="truncate">{label}</span>
      <span className="shrink-0 font-mono tabular-nums text-[#E6E8EC]">{Number(value.toFixed(step < 1 ? 2 : 0))}</span>
    </span>
    <input type="range" aria-label={label} min={min} max={max} step={step} value={clamp(value, min, max)} disabled={disabled}
      onChange={(event) => onChange(Number(event.target.value))}
      className="studio-slider w-full disabled:opacity-35" />
  </label>
);

const DEFAULT_HSL_SECONDARY: HslSecondaryGrade = {
  enabled: false, hueCenter: 45, hueWidth: 45, hueShift: 0, saturation: 0, luminance: 0, softness: 35,
  saturationCenter: 50, saturationWidth: 100, luminanceCenter: 50, luminanceWidth: 100,
  denoise: 0, blur: 0, correctionTint: { r: 0, g: 0, b: 0, luma: 0 },
  correctionTemp: 0, correctionTintShift: 0, correctionContrast: 0, correctionSharpen: 0, correctionSaturation: 0,
};

const DEFAULT_RGB_CURVES: LumetriRgbCurves = {
  master: { shadows: 0, midtones: 0, highlights: 0 },
  red: { shadows: 0, midtones: 0, highlights: 0 },
  green: { shadows: 0, midtones: 0, highlights: 0 },
  blue: { shadows: 0, midtones: 0, highlights: 0 },
};

const DEFAULT_SECONDARY_CURVES: LumetriSecondaryCurves = {
  hueVsSat: [0, 0, 0, 0, 0],
  hueVsHue: [0, 0, 0, 0, 0],
  hueVsLuma: [0, 0, 0, 0, 0],
  lumaVsSat: [0, 0, 0, 0, 0],
  satVsSat: [0, 0, 0, 0, 0],
};

const CURVE_NAMES: { key: keyof LumetriSecondaryCurves; label: string; min: number; max: number }[] = [
  { key: 'hueVsSat', label: 'Hue vs Sat', min: -100, max: 100 },
  { key: 'hueVsHue', label: 'Hue vs Hue', min: -180, max: 180 },
  { key: 'hueVsLuma', label: 'Hue vs Luma', min: -100, max: 100 },
  { key: 'lumaVsSat', label: 'Luma vs Sat', min: -100, max: 100 },
  { key: 'satVsSat', label: 'Sat vs Sat', min: -100, max: 100 },
];

interface CurveControlProps {
  label: string;
  values: number[];
  min: number;
  max: number;
  onChange: (values: number[]) => void;
}

const CurveControl: React.FC<CurveControlProps> = ({ label, values, min, max, onChange }) => (
  <div className="rounded border border-[#2B303A] bg-[#0E1013] p-2">
    <div className="mb-2 flex items-center justify-between text-[10px] font-semibold text-[#D2D8E2]">
      <span>{label}</span>
      <button type="button" onClick={() => onChange([0, 0, 0, 0, 0])} className="text-[9px] text-[#8390A1] hover:text-white">Reset</button>
    </div>
    <div className="grid grid-cols-5 gap-1">
      {values.slice(0, 5).map((value, index) => (
        <label key={index} className="min-w-0 text-center">
          <span className="mb-0.5 block text-[8px] text-[#788394]">{['0', '25', '50', '75', '100'][index]}</span>
          <input type="number" aria-label={`${label} point ${index + 1}`} min={min} max={max} step={1} value={Math.round(value)}
            onChange={(event) => {
              const next = [...values];
              next[index] = clamp(Number(event.target.value) || 0, min, max);
              onChange(next);
            }}
            className="w-full min-w-0 rounded border border-[#303744] bg-[#171B22] px-0.5 py-1 text-center font-mono text-[9px] text-[#E6E8EC]" />
        </label>
      ))}
    </div>
    <div className="mt-2 grid grid-cols-5 gap-1">
      {values.slice(0, 5).map((value, index) => (
        <input key={index} type="range" aria-label={`${label} curve point ${index + 1}`} min={min} max={max} value={value}
          onChange={(event) => { const next = [...values]; next[index] = Number(event.target.value); onChange(next); }}
          className="h-3 w-full accent-[#70A8EA]" />
      ))}
    </div>
  </div>
);

export const DaVinciColorPanel: React.FC<DaVinciColorPanelProps> = ({
  selectedClip,
  playheadTime = 0,
  scopeRefreshKey = '',
  onUpdateColorGrade,
  onUpdateColorGraph,
}) => {
  const inputLutRef = useRef<HTMLInputElement>(null);
  const lookLutRef = useRef<HTMLInputElement>(null);
  // Keep this hook above all conditional returns. The Color tab can mount with
  // no selected clip and receive one later without changing React hook order.
  const pendingGradeHistoryRef = useRef(false);
  const [status, setStatus] = useState<string | null>(null);
  const [paletteQuery, setPaletteQuery] = useState('');
  const [paletteFavoritesOnly, setPaletteFavoritesOnly] = useState(false);
  const [favoritePaletteIds, setFavoritePaletteIds] = useState<string[]>(() => {
    try {
      const stored = JSON.parse(window.localStorage.getItem('kinetix_color_palette_favorites_v1') || '[]');
      return Array.isArray(stored) ? stored.filter((item): item is string => typeof item === 'string') : [];
    } catch {
      return [];
    }
  });
  const filteredColorPalettes = useMemo(() => {
    const query = paletteQuery.trim().toLowerCase();
    return COLOR_PALETTES.filter((palette) =>
      (!paletteFavoritesOnly || favoritePaletteIds.includes(palette.id)) &&
      (!query || palette.name.toLowerCase().includes(query) || palette.id.toLowerCase().includes(query))
    );
  }, [paletteQuery, paletteFavoritesOnly, favoritePaletteIds]);
  const [referenceFrame, setReferenceFrame] = useState<string | null>(null);
  const [comparisonFrame, setComparisonFrame] = useState<string | null>(null);
  const [selectedColorNodeId, setSelectedColorNodeId] = useState('color-primary');
  const colorGraph = useMemo(
    () => selectedClip?.colorGraph ?? createDefaultColorNodeGraph(selectedClip?.colorGrade),
    [selectedClip?.id, selectedClip?.colorGraph, selectedClip?.colorGrade]
  );
  useEffect(() => {
    try { window.localStorage.setItem('kinetix_color_palette_favorites_v1', JSON.stringify(favoritePaletteIds)); } catch { /* palette favorites remain for this session */ }
  }, [favoritePaletteIds]);

  useEffect(() => {
    pendingGradeHistoryRef.current = false;
    if (!selectedClip) return;
    setSelectedColorNodeId('color-primary');
    if (!selectedClip.colorGraph) onUpdateColorGraph(selectedClip.id, createDefaultColorNodeGraph(selectedClip.colorGrade));
  }, [selectedClip?.id]);

  if (!selectedClip || selectedClip.kind === 'audio' || selectedClip.kind === 'camera' || selectedClip.kind === 'light' || selectedClip.kind === 'null') {
    return (
      <div className="space-y-3 p-1">
        <VideoScopesPanel playheadTime={playheadTime} gradeSignature="idle" scopeRefreshKey={scopeRefreshKey} />
        <div className="space-y-1.5 rounded border border-dashed border-[#303744] bg-[#14161A] p-3 text-center">
          <Palette className="mx-auto h-6 w-6 text-[#66758B]" />
          <p className="text-xs font-medium text-[#D6DDE8]">Select a visual layer</p>
          <p className="text-[10px] leading-4 text-[#8C97A7]">Lumetri Color controls grade the selected footage, image, title, shape or adjustment layer.</p>
        </div>
      </div>
    );
  }

  const activeColorNode = colorGraph.nodes.find((node) => node.id === selectedColorNodeId && node.kind !== 'input' && node.kind !== 'output')
    ?? colorGraph.nodes.find((node) => node.kind === 'primary')!;
  const grade: ColorWheelGrade = { ...DEFAULT_COLOR_GRADE, ...(activeColorNode.grade ?? {}), enabled: true };

  const patchGrade = (patch: Partial<ColorWheelGrade>) => {
    const nodeGrade = { ...(activeColorNode.grade ?? {}), ...patch, enabled: true };
    const enabledGraph = updateColorNode(colorGraph, activeColorNode.id, { enabled: true });
    const nextGraph = updateColorNodeGrade(enabledGraph, activeColorNode.id, nodeGrade as ColorWheelGrade);
    // The graph callback syncs graph + compatibility grade in one state update.
    if (selectedClip.colorGraph) {
      const recordHistory = !pendingGradeHistoryRef.current;
      pendingGradeHistoryRef.current = true;
      onUpdateColorGraph(selectedClip.id, nextGraph, recordHistory);
    } else {
      onUpdateColorGrade(selectedClip.id, { ...grade, ...patch, enabled: true });
    }
  };
  const secondary = { ...DEFAULT_HSL_SECONDARY, ...(grade.hslSecondary ?? {}) };
  const rgbCurves = grade.rgbCurves ?? DEFAULT_RGB_CURVES;
  const secondaryCurves = grade.lumetriCurves ?? DEFAULT_SECONDARY_CURVES;

  const importInputLut = async (file: File) => {
    try {
      const parsed = parseCubeLut(await file.text(), file.name);
      patchGrade({ inputLut: parsed.name, inputLutData: parsed });
      setStatus(`Input LUT loaded · ${parsed.name} · ${parsed.size}³`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Could not read the input .cube LUT.');
    }
  };

  const importLookLut = async (file: File) => {
    try {
      const parsed = parseCubeLut(await file.text(), file.name);
      patchGrade({ look: parsed.name, lookLutData: parsed });
      setStatus(`Creative look loaded · ${parsed.name} · ${parsed.size}³`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Could not read the creative .cube LUT.');
    }
  };

  const pickWhiteBalance = async () => {
    type EyeDropperResult = { sRGBHex: string };
    type EyeDropperLike = { open: () => Promise<EyeDropperResult> };
    const constructor = (window as unknown as { EyeDropper?: new () => EyeDropperLike }).EyeDropper;
    if (!constructor) {
      setStatus('White Balance Selector is not supported by this browser. Use Temperature and Tint sliders instead.');
      return;
    }
    try {
      const result = await new constructor().open();
      const [red, green, blue] = hexToRgb(result.sRGBHex);
      // Neutralize a sampled patch: blue/red difference adjusts temperature;
      // green-magenta difference adjusts tint.
      const temperature = clamp(((blue - red) / 255) * 110, -100, 100);
      const tint = clamp(((green - (red + blue) / 2) / 255) * 150, -100, 100);
      patchGrade({ temp: Math.round(temperature), tint: Math.round(tint) });
      setStatus(`White balance sampled from ${result.sRGBHex} · Temperature/Tint adjusted`);
    } catch {
      setStatus('White Balance Selector cancelled.');
    }
  };

  const captureComparison = (target: 'reference' | 'current') => {
    const canvas = document.querySelector<HTMLCanvasElement>('[data-testid="composition-canvas"]');
    if (!canvas) { setStatus('Composition preview canvas was not found.'); return; }
    try {
      const data = canvas.toDataURL('image/png');
      if (target === 'reference') setReferenceFrame(data);
      else setComparisonFrame(data);
      setStatus(target === 'reference' ? 'Reference comparison frame captured.' : 'Current graded comparison frame captured.');
    } catch {
      setStatus('Could not capture the preview canvas. Try again after the preview updates.');
    }
  };

  const signatureForWheel = (channel?: ColorWheelChannel) =>
    channel ? [channel.r, channel.g, channel.b, channel.luma].join(',') : '';
  const signatureForLut = (lut: ColorWheelGrade['inputLutData']) => {
    if (!lut) return '';
    const middle = Math.floor(lut.data.length / 2);
    return [
      lut.name, lut.size, lut.data.length,
      lut.data[0]?.join(','), lut.data[middle]?.join(','), lut.data[lut.data.length - 1]?.join(','),
    ].join(':');
  };
  // Scopes sample the Program Monitor canvas. Include every grade family so a
  // wheel, creative tint, secondary correction or newly loaded LUT refreshes
  // the waveform/parade/vectorscope immediately, not only the preview image.
  const gradeSignature = [
    selectedClip.id, grade.enabled,
    grade.lut, signatureForLut(grade.lutData),
    grade.inputLut, signatureForLut(grade.inputLutData),
    grade.look, grade.lookIntensity, signatureForLut(grade.lookLutData),
    grade.temp, grade.tint, grade.exposureStops, grade.pivot, grade.hue,
    grade.contrast, grade.saturation, grade.creativeSaturation, grade.vibrance, grade.colorBoost,
    grade.highlights, grade.shadows, grade.whites, grade.blacks, grade.dehaze, grade.clarity,
    grade.midtoneDetail, grade.sharpenAmount, grade.curveBlacks, grade.curveMidtones, grade.curveWhites,
    grade.fadedFilm, grade.vignetteAmount, grade.vignetteMidpoint, grade.vignetteRoundness, grade.vignetteFeather,
    signatureForWheel(grade.lift), signatureForWheel(grade.gamma), signatureForWheel(grade.gain),
    signatureForWheel(grade.offset), signatureForWheel(grade.shadowTint), signatureForWheel(grade.highlightTint),
    secondary.enabled, secondary.hueCenter, secondary.hueWidth, secondary.hueShift,
    secondary.saturation, secondary.luminance, secondary.softness,
    secondary.saturationCenter, secondary.saturationWidth, secondary.luminanceCenter, secondary.luminanceWidth,
    secondary.denoise, secondary.blur, signatureForWheel(secondary.correctionTint),
    secondary.correctionTemp, secondary.correctionTintShift, secondary.correctionContrast,
    secondary.correctionSharpen, secondary.correctionSaturation,
    ...Object.values(rgbCurves).flatMap((channel) => [channel.shadows, channel.midtones, channel.highlights]),
    ...Object.values(secondaryCurves).flat(),
  ].join('|');

  const updateRgbCurve = (channel: keyof LumetriRgbCurves, key: 'shadows' | 'midtones' | 'highlights', value: number) => {
    patchGrade({ rgbCurves: { ...rgbCurves, [channel]: { ...rgbCurves[channel], [key]: value } } });
  };
  const togglePaletteFavorite = (id: string) => {
    setFavoritePaletteIds((current) => current.includes(id)
      ? current.filter((item) => item !== id)
      : [...current, id]);
  };
  const copyPaletteHex = async (hex: string) => {
    try {
      await navigator.clipboard.writeText(hex.toUpperCase());
      setStatus('Copied ' + hex.toUpperCase());
    } catch {
      setStatus('Clipboard access is unavailable in this window.');
    }
  };
  const copyPaletteCss = async (palette: (typeof COLOR_PALETTES)[number]) => {
    const css = `:root {\n${palette.colors.map((color, index) => `  --${palette.id}-${index + 1}: ${color};`).join('\n')}\n}`;
    try {
      await navigator.clipboard.writeText(css);
      setStatus(palette.name + ' CSS variables copied.');
    } catch {
      setStatus('Clipboard access is unavailable in this window.');
    }
  };
  const applyPaletteMood = (palette: (typeof COLOR_PALETTES)[number]) => {
    patchGrade({
      shadowTint: hexToWheelChannel(palette.colors[1]),
      highlightTint: hexToWheelChannel(palette.colors[4]),
    });
    setStatus(palette.name + ' applied to shadow and highlight tint.');
  };

  return (
    <div
      className="space-y-2.5 p-1"
      data-testid="davinci-color-panel"
      onPointerUp={() => { pendingGradeHistoryRef.current = false; }}
      onPointerCancel={() => { pendingGradeHistoryRef.current = false; }}
      onKeyUpCapture={() => { pendingGradeHistoryRef.current = false; }}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          pendingGradeHistoryRef.current = false;
        }
      }}
    >
      <ColorNodeGraphEditor graph={colorGraph} selectedNodeId={activeColorNode.id} onSelectNode={setSelectedColorNodeId} onChange={(nextGraph) => onUpdateColorGraph(selectedClip.id, nextGraph)} />
      <VideoScopesPanel playheadTime={playheadTime} gradeSignature={gradeSignature} scopeRefreshKey={scopeRefreshKey} />

      <details className="rounded border border-[#303744] bg-[#121821]" data-testid="color-palette-library">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-2.5 py-2 text-[10px] font-semibold text-[#D9E7F7]">
          <span className="flex items-center gap-1.5"><Palette className="h-3.5 w-3.5 text-[#D6B56F]" />Color Palette Library</span>
          <span className="text-[8px] font-medium text-[#8195AD]">{filteredColorPalettes.length}/{COLOR_PALETTES.length}</span>
        </summary>
        <div className="space-y-2 border-t border-[#293545] p-2">
          <div className="flex items-center gap-1.5">
            <input type="search" value={paletteQuery} onChange={(event) => setPaletteQuery(event.target.value)}
              placeholder="Search palettes..." aria-label="Search color palettes"
              className="min-w-0 flex-1 rounded border border-[#303C4D] bg-[#0C121A] px-2 py-1.5 text-[9px] text-[#E6EDF7]" />
            <button type="button" onClick={() => setPaletteFavoritesOnly((value) => !value)}
              aria-pressed={paletteFavoritesOnly}
              className={`rounded border px-2 py-1.5 text-[9px] font-semibold ${paletteFavoritesOnly ? 'border-[#8A6A35] bg-[#362A19] text-[#F5D18A]' : 'border-[#303C4D] bg-[#151E29] text-[#8FA2B9]'}`}>
              ★ Saved
            </button>
          </div>
          {filteredColorPalettes.length === 0 ? (
            <div className="rounded border border-dashed border-[#34445A] px-3 py-4 text-center text-[9px] text-[#8193A8]">
              No matching palettes. Clear search or turn off Saved only.
            </div>
          ) : (
            <div className="max-h-64 space-y-1.5 overflow-y-auto pr-0.5">
              {filteredColorPalettes.map((palette) => (
                <div key={palette.id} className="rounded border border-[#293746] bg-[#0E151F] p-2">
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <span className="min-w-0 truncate text-[9px] font-semibold text-[#DCE7F5]">{palette.name}</span>
                    <button type="button" onClick={() => togglePaletteFavorite(palette.id)}
                      aria-label={favoritePaletteIds.includes(palette.id) ? 'Remove palette favorite' : 'Save palette favorite'}
                      aria-pressed={favoritePaletteIds.includes(palette.id)}
                      className={`shrink-0 rounded p-1 ${favoritePaletteIds.includes(palette.id) ? 'text-[#F5C76E]' : 'text-[#6F829A] hover:text-white'}`}>
                      <Star className={`h-3 w-3 ${favoritePaletteIds.includes(palette.id) ? 'fill-current' : ''}`} />
                    </button>
                  </div>
                  <div className="grid grid-cols-5 gap-1">
                    {palette.colors.map((color, index) => (
                      <button key={index} type="button" onClick={() => void copyPaletteHex(color)}
                        title={color + ' · Copy HEX'} aria-label={palette.name + ' color ' + (index + 1) + ' ' + color + ' · Copy HEX'}
                        className="group relative h-7 min-w-0 rounded border border-white/10 transition-transform hover:scale-[1.04]"
                        style={{ backgroundColor: color }}>
                        <span className="sr-only">{color}</span>
                      </button>
                    ))}
                  </div>
                  <div className="mt-1.5 flex items-center gap-1">
                    <button type="button" onClick={() => applyPaletteMood(palette)}
                      className="flex-1 rounded border border-[#42536A] bg-[#1A2A3C] px-2 py-1.5 text-[8px] font-semibold text-[#C7DDF7] hover:bg-[#243A53]">
                      Apply Shadow / Highlight Mood
                    </button>
                    <button type="button" onClick={() => void copyPaletteCss(palette)}
                      className="rounded border border-[#343B47] bg-[#171E28] px-2 py-1.5 text-[8px] font-semibold text-[#9FB1C7] hover:text-white">
                      Copy CSS
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </details>

      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <Palette className="h-3.5 w-3.5 shrink-0 text-[#F59E0B]" />
          <span className="truncate text-xs font-semibold text-[#E6E8EC]">Node Color Grading</span>
          <span className="rounded bg-[#243246] px-1.5 py-0.5 text-[8px] font-semibold text-[#B9D5F7]">6 SECTIONS</span>
        </div>
        <button type="button" onClick={() => { const resetGraph = createDefaultColorNodeGraph({ ...DEFAULT_COLOR_GRADE, enabled: false }); if (selectedClip.colorGraph) onUpdateColorGraph(selectedClip.id, resetGraph); else onUpdateColorGrade(selectedClip.id, { ...DEFAULT_COLOR_GRADE, enabled: false }); setStatus('Color graph reset.'); }}
          className="flex shrink-0 items-center gap-1 text-[10px] text-[#9BA1AD] hover:text-white"><RotateCcw className="h-3 w-3" />Reset</button>
      </div>

      {activeColorNode.kind === 'primary' && (
      <details open className="rounded border border-[#303744] bg-[#12151A]">
        <summary className="cursor-pointer select-none px-2.5 py-2 text-[10px] font-semibold uppercase tracking-wider text-[#E3E9F2]">1 · Basic Correction</summary>
        <div className="space-y-3 border-t border-[#272E39] p-2.5">
          <div className="space-y-2 rounded border border-[#2B303A] bg-[#0E1013] p-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-[10px] font-semibold text-[#B9C7D9]">Input LUT</label>
              <button type="button" onClick={() => inputLutRef.current?.click()} className="flex items-center gap-1 rounded border border-[#384254] px-2 py-1 text-[9px] font-semibold text-[#C8D7F0] hover:bg-[#202B3B]"><Upload className="h-3 w-3" />Import .cube</button>
            </div>
            <input ref={inputLutRef} type="file" accept=".cube,text/plain" className="hidden" aria-label="Import camera input LUT" onChange={(event) => { const file = event.currentTarget.files?.[0]; if (file) void importInputLut(file); event.currentTarget.value = ''; }} />
            <select aria-label="Selected Input LUT" value={grade.inputLutData?.name ?? grade.lutData?.name ?? grade.inputLut ?? 'None'}
              onChange={(event) => {
                if (event.target.value === 'None') patchGrade({ inputLut: 'None', inputLutData: undefined, lut: 'None', lutData: undefined });
              }}
              className="w-full rounded border border-[#303744] bg-[#171B22] px-2 py-1.5 text-[10px] text-[#E6E8EC]">
              <option value="None">None · Bypass Input LUT</option>
              {(grade.inputLutData || grade.lutData) && <option value={grade.inputLutData?.name ?? grade.lutData?.name ?? grade.inputLut ?? 'Imported'}>{grade.inputLutData?.name ?? grade.lutData?.name ?? grade.inputLut} · Imported .cube</option>}
            </select>
            {(grade.inputLutData || grade.lutData) && <button type="button" onClick={() => patchGrade({ inputLut: 'None', inputLutData: undefined, lut: 'None', lutData: undefined })} className="text-right text-[9px] text-[#A8B6C8] hover:text-white">Clear Input LUT</button>}
          </div>
          <button type="button" onClick={() => void pickWhiteBalance()} className="flex w-full items-center justify-center gap-2 rounded border border-[#34445A] bg-[#1A2431] px-2.5 py-2 text-[10px] font-semibold text-[#D5E4F5] hover:bg-[#223246]"><Pipette className="h-3.5 w-3.5" />White Balance Selector · Eyedropper</button>
          <div className="grid grid-cols-2 gap-x-3 gap-y-2.5">
            <GradeSlider label="Temperature" value={grade.temp} min={-100} max={100} onChange={(temp) => patchGrade({ temp })} />
            <GradeSlider label="Tint" value={grade.tint} min={-100} max={100} onChange={(tint) => patchGrade({ tint })} />
            <GradeSlider label="Exposure" value={grade.exposureStops ?? 0} min={-5} max={5} step={0.1} onChange={(exposureStops) => patchGrade({ exposureStops })} />
            <GradeSlider label="Contrast" value={grade.contrast} min={50} max={180} onChange={(contrast) => patchGrade({ contrast })} />
            <GradeSlider label="Highlights" value={grade.highlights ?? 0} min={-100} max={100} onChange={(highlights) => patchGrade({ highlights })} />
            <GradeSlider label="Shadows" value={grade.shadows ?? 0} min={-100} max={100} onChange={(shadows) => patchGrade({ shadows })} />
            <GradeSlider label="Whites" value={grade.whites ?? 0} min={-100} max={100} onChange={(whites) => patchGrade({ whites })} />
            <GradeSlider label="Blacks" value={grade.blacks ?? 0} min={-100} max={100} onChange={(blacks) => patchGrade({ blacks })} />
            <div className="col-span-2"><GradeSlider label="Saturation" value={grade.saturation} min={0} max={200} onChange={(saturation) => patchGrade({ saturation })} /></div>
          </div>
        </div>
      </details>
      )}

      {activeColorNode.kind === 'look' && (
<details className="rounded border border-[#303744] bg-[#12151A]">
        <summary className="cursor-pointer select-none px-2.5 py-2 text-[10px] font-semibold uppercase tracking-wider text-[#E3E9F2]">2 · Creative</summary>
        <div className="space-y-3 border-t border-[#272E39] p-2.5">
          <div className="space-y-2 rounded border border-[#2B303A] bg-[#0E1013] p-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-[10px] font-semibold text-[#B9C7D9]">Look</label>
              <button type="button" onClick={() => lookLutRef.current?.click()} className="flex items-center gap-1 rounded border border-[#384254] px-2 py-1 text-[9px] font-semibold text-[#C8D7F0] hover:bg-[#202B3B]"><Upload className="h-3 w-3" />Import .cube</button>
            </div>
            <input ref={lookLutRef} type="file" accept=".cube,text/plain" className="hidden" aria-label="Import creative look LUT" onChange={(event) => { const file = event.currentTarget.files?.[0]; if (file) void importLookLut(file); event.currentTarget.value = ''; }} />
            <select aria-label="Creative Look" value={grade.look ?? 'None'} onChange={(event) => patchGrade({ look: event.target.value, lookLutData: undefined })}
              className="w-full rounded border border-[#303744] bg-[#171B22] px-2 py-1.5 text-[10px] text-[#E6E8EC]">
              <option value="None">None · No Look</option>
              <option value="Kodak Film Print">Kodak Film Print</option>
              <option value="Fuji Eterna Soft">Fuji Eterna Soft</option>
              <option value="Teal & Orange Blockbuster">Teal & Orange Blockbuster</option>
              <option value="Bleach Bypass">Bleach Bypass</option>
              <option value="Cyberpunk Neon">Cyberpunk Neon</option>
              <option value="Noir Monochrome">Noir Monochrome</option>
              <option value="Vintage Fade">Vintage Fade</option>
              {grade.lookLutData && <option value={grade.lookLutData.name}>{grade.lookLutData.name} · Imported .cube</option>}
            </select>
            {grade.lookLutData && <p className="text-[9px] text-[#8D95A5]">Imported look: {grade.lookLutData.name}</p>}
          </div>
          <GradeSlider label="Intensity" value={grade.lookIntensity ?? 100} min={0} max={100} onChange={(lookIntensity) => patchGrade({ lookIntensity })} />
          <GradeSlider label="Faded Film" value={grade.fadedFilm ?? 0} min={0} max={100} onChange={(fadedFilm) => patchGrade({ fadedFilm })} />
          <GradeSlider label="Sharpen" value={grade.sharpenAmount ?? 0} min={0} max={100} onChange={(sharpenAmount) => patchGrade({ sharpenAmount })} />
          <GradeSlider label="Vibrance" value={grade.vibrance ?? 0} min={-100} max={100} onChange={(vibrance) => patchGrade({ vibrance })} />
          <GradeSlider label="Saturation" value={grade.creativeSaturation ?? 100} min={0} max={200} onChange={(creativeSaturation) => patchGrade({ creativeSaturation })} />
          <div className="grid grid-cols-2 gap-2">
            <ColorWheelControl label="Shadow Tint" channel={grade.shadowTint ?? { r: 0, g: 0, b: 0, luma: 0 }} onChange={(shadowTint) => patchGrade({ shadowTint })} />
            <ColorWheelControl label="Highlight Tint" channel={grade.highlightTint ?? { r: 0, g: 0, b: 0, luma: 0 }} onChange={(highlightTint) => patchGrade({ highlightTint })} />
          </div>
        </div>
      </details>
      )}

      {activeColorNode.kind === 'curves' && (
<details className="rounded border border-[#303744] bg-[#12151A]">
        <summary className="cursor-pointer select-none px-2.5 py-2 text-[10px] font-semibold uppercase tracking-wider text-[#E3E9F2]">3 · Curves</summary>
        <div className="space-y-2.5 border-t border-[#272E39] p-2.5">
          <div className="text-[9px] font-semibold uppercase tracking-wider text-[#9EADC0]">RGB Tonal Curves · Master / Red / Green / Blue</div>
          {(['master', 'red', 'green', 'blue'] as const).map((channel) => (
            <div key={channel} className="rounded border border-[#2B303A] bg-[#0E1013] p-2">
              <div className="mb-2 text-[10px] font-semibold capitalize text-[#D0D8E4]">{channel}</div>
              <div className="grid grid-cols-3 gap-2">
                {([
                  ['Shadows', 'shadows'],
                  ['Midtones', 'midtones'],
                  ['Highlights', 'highlights'],
                ] as const).map(([label, key]) => (
                  <GradeSlider key={key} label={label} value={rgbCurves[channel][key]} min={-100} max={100}
                    onChange={(value) => updateRgbCurve(channel, key, value)} />
                ))}
              </div>
            </div>
          ))}
          <div className="border-t border-[#303744] pt-2">
            <div className="mb-2 text-[9px] font-semibold uppercase tracking-wider text-[#9EADC0]">5-Point Curve Parameters</div>
            {CURVE_NAMES.map((curve) => (
              <CurveControl key={curve.key} label={curve.label} min={curve.min} max={curve.max}
                values={secondaryCurves[curve.key]}
                onChange={(values) => patchGrade({ lumetriCurves: { ...secondaryCurves, [curve.key]: values } })} />
            ))}
          </div>
        </div>
      </details>
      )}

      {activeColorNode.kind === 'primary' && (
<details className="rounded border border-[#303744] bg-[#12151A]">
        <summary className="cursor-pointer select-none px-2.5 py-2 text-[10px] font-semibold uppercase tracking-wider text-[#E3E9F2]">4 · Color Wheels &amp; Match</summary>
        <div className="space-y-3 border-t border-[#272E39] p-2.5">
          <div className="rounded border border-[#2B303A] bg-[#0E1013] p-2">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-[10px] font-semibold text-[#D6DDE8]">Color Match · Neutral Reference</span>
              <button type="button" onClick={() => void pickWhiteBalance()} className="flex items-center gap-1 rounded border border-[#384254] px-2 py-1 text-[9px] text-[#C8D7F0] hover:bg-[#202B3B]"><Pipette className="h-3 w-3" />Sample</button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button type="button" onClick={() => captureComparison('reference')} className="flex items-center gap-1 rounded border border-[#384254] px-2 py-1.5 text-[9px] text-[#C8D7F0] hover:bg-[#202B3B]"><Camera className="h-3 w-3" />Capture Reference</button>
              <button type="button" onClick={() => captureComparison('current')} className="flex items-center gap-1 rounded border border-[#384254] px-2 py-1.5 text-[9px] text-[#C8D7F0] hover:bg-[#202B3B]"><Eye className="h-3 w-3" />Capture Current</button>
              {(referenceFrame || comparisonFrame) && <button type="button" onClick={() => { setReferenceFrame(null); setComparisonFrame(null); }} className="flex items-center gap-1 rounded border border-[#384254] px-2 py-1.5 text-[9px] text-[#AAB5C4] hover:bg-[#202B3B]"><EyeOff className="h-3 w-3" />Clear Compare</button>}
            </div>
            {(referenceFrame || comparisonFrame) && (
              <div className="mt-2 grid grid-cols-2 gap-2">
                <div className="min-w-0"><div className="mb-1 text-[9px] text-[#8794A6]">Reference</div>{referenceFrame ? <img src={referenceFrame} alt="Captured color reference frame" className="aspect-video w-full rounded border border-[#303744] object-contain" /> : <div className="flex aspect-video items-center justify-center rounded border border-dashed border-[#303744] text-[9px] text-[#68778B]">Not captured</div>}</div>
                <div className="min-w-0"><div className="mb-1 text-[9px] text-[#8794A6]">Current Grade</div>{comparisonFrame ? <img src={comparisonFrame} alt="Captured current graded frame" className="aspect-video w-full rounded border border-[#303744] object-contain" /> : <div className="flex aspect-video items-center justify-center rounded border border-dashed border-[#303744] text-[9px] text-[#68778B]">Capture after grading</div>}</div>
              </div>
            )}
            <p className="mt-2 text-[9px] leading-4 text-[#7F8998]">Capture the preview before and after adjustments for visual comparison. Neutral sample matching uses the browser eyedropper; automatic face detection is not included.</p>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <ColorWheelControl label="Shadows · Lift" channel={grade.lift} onChange={(lift) => patchGrade({ lift })} />
            <ColorWheelControl label="Midtones · Gamma" channel={grade.gamma} onChange={(gamma) => patchGrade({ gamma })} />
            <ColorWheelControl label="Highlights · Gain" channel={grade.gain} onChange={(gain) => patchGrade({ gain })} />
          </div>
        </div>
      </details>
      )}

      {activeColorNode.kind === 'secondary' && (
<details className="rounded border border-[#303744] bg-[#12151A]">
        <summary className="cursor-pointer select-none px-2.5 py-2 text-[10px] font-semibold uppercase tracking-wider text-[#E3E9F2]">5 · HSL Secondary</summary>
        <div className="space-y-3 border-t border-[#272E39] p-2.5">
          <label className="flex items-center justify-between text-[10px] text-[#D6DDE8]">
            <span>Enable HSL Secondary</span>
            <input type="checkbox" checked={secondary.enabled} onChange={(event) => patchGrade({ hslSecondary: { ...secondary, enabled: event.target.checked } })} className="accent-[#60A5FA]" />
          </label>
          <div className="h-2 rounded-full bg-gradient-to-r from-red-500 via-yellow-400 via-green-500 via-cyan-400 via-blue-500 via-purple-500 to-red-500" />
          <div className="rounded border border-[#2B303A] bg-[#0E1013] p-2">
            <div className="mb-2 text-[10px] font-semibold text-[#CBD5E1]">Key · Hue / Saturation / Luminance</div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-2.5">
              <GradeSlider label="Hue Center" value={secondary.hueCenter} min={0} max={360} disabled={!secondary.enabled} onChange={(hueCenter) => patchGrade({ hslSecondary: { ...secondary, hueCenter } })} />
              <GradeSlider label="Hue Range" value={secondary.hueWidth} min={5} max={180} disabled={!secondary.enabled} onChange={(hueWidth) => patchGrade({ hslSecondary: { ...secondary, hueWidth } })} />
              <GradeSlider label="Saturation Center" value={secondary.saturationCenter ?? 50} min={0} max={100} disabled={!secondary.enabled} onChange={(saturationCenter) => patchGrade({ hslSecondary: { ...secondary, saturationCenter } })} />
              <GradeSlider label="Saturation Range" value={secondary.saturationWidth ?? 100} min={1} max={100} disabled={!secondary.enabled} onChange={(saturationWidth) => patchGrade({ hslSecondary: { ...secondary, saturationWidth } })} />
              <GradeSlider label="Luminance Center" value={secondary.luminanceCenter ?? 50} min={0} max={100} disabled={!secondary.enabled} onChange={(luminanceCenter) => patchGrade({ hslSecondary: { ...secondary, luminanceCenter } })} />
              <GradeSlider label="Luminance Range" value={secondary.luminanceWidth ?? 100} min={1} max={100} disabled={!secondary.enabled} onChange={(luminanceWidth) => patchGrade({ hslSecondary: { ...secondary, luminanceWidth } })} />
            </div>
          </div>
          <div className="rounded border border-[#2B303A] bg-[#0E1013] p-2">
            <div className="mb-2 text-[10px] font-semibold text-[#CBD5E1]">Selection Refinement · Threshold / Feather</div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-2.5">
              <GradeSlider label="Matte Threshold" value={secondary.denoise ?? 0} min={0} max={100} disabled={!secondary.enabled} onChange={(denoise) => patchGrade({ hslSecondary: { ...secondary, denoise } })} />
              <GradeSlider label="Extra Edge Feather" value={secondary.blur ?? 0} min={0} max={100} disabled={!secondary.enabled} onChange={(blur) => patchGrade({ hslSecondary: { ...secondary, blur } })} />
              <div className="col-span-2"><GradeSlider label="Feather / Softness" value={secondary.softness} min={0} max={100} disabled={!secondary.enabled} onChange={(softness) => patchGrade({ hslSecondary: { ...secondary, softness } })} /></div>
            </div>
          </div>
          <div className="rounded border border-[#2B303A] bg-[#0E1013] p-2">
            <div className="mb-2 text-[10px] font-semibold text-[#CBD5E1]">Correction</div>
            <div className="grid grid-cols-2 gap-2">
              <ColorWheelControl label="Correction Wheel" channel={secondary.correctionTint ?? { r: 0, g: 0, b: 0, luma: 0 }} onChange={(correctionTint) => patchGrade({ hslSecondary: { ...secondary, correctionTint } })} />
              <div className="space-y-2">
                <GradeSlider label="Temperature" value={secondary.correctionTemp ?? 0} min={-100} max={100} disabled={!secondary.enabled} onChange={(correctionTemp) => patchGrade({ hslSecondary: { ...secondary, correctionTemp } })} />
                <GradeSlider label="Tint" value={secondary.correctionTintShift ?? 0} min={-100} max={100} disabled={!secondary.enabled} onChange={(correctionTintShift) => patchGrade({ hslSecondary: { ...secondary, correctionTintShift } })} />
                <GradeSlider label="Contrast" value={secondary.correctionContrast ?? 0} min={-100} max={100} disabled={!secondary.enabled} onChange={(correctionContrast) => patchGrade({ hslSecondary: { ...secondary, correctionContrast } })} />
                <GradeSlider label="Sharpen" value={secondary.correctionSharpen ?? 0} min={0} max={100} disabled={!secondary.enabled} onChange={(correctionSharpen) => patchGrade({ hslSecondary: { ...secondary, correctionSharpen } })} />
                <GradeSlider label="Saturation" value={secondary.correctionSaturation ?? 0} min={-100} max={100} disabled={!secondary.enabled} onChange={(correctionSaturation) => patchGrade({ hslSecondary: { ...secondary, correctionSaturation } })} />
              </div>
            </div>
            <div className="mt-2 grid grid-cols-3 gap-2">
              <GradeSlider label="Hue Shift" value={secondary.hueShift} min={-180} max={180} disabled={!secondary.enabled} onChange={(hueShift) => patchGrade({ hslSecondary: { ...secondary, hueShift } })} />
              <GradeSlider label="Saturation" value={secondary.saturation} min={-100} max={100} disabled={!secondary.enabled} onChange={(saturation) => patchGrade({ hslSecondary: { ...secondary, saturation } })} />
              <GradeSlider label="Luminance" value={secondary.luminance} min={-100} max={100} disabled={!secondary.enabled} onChange={(luminance) => patchGrade({ hslSecondary: { ...secondary, luminance } })} />
            </div>
          </div>
        </div>
      </details>
      )}

      {activeColorNode.kind === 'look' && (
<details className="rounded border border-[#303744] bg-[#12151A]">
        <summary className="cursor-pointer select-none px-2.5 py-2 text-[10px] font-semibold uppercase tracking-wider text-[#E3E9F2]">6 · Vignette</summary>
        <div className="grid grid-cols-2 gap-3 border-t border-[#272E39] p-2.5">
          <GradeSlider label="Amount" value={grade.vignetteAmount ?? 0} min={-100} max={100} onChange={(vignetteAmount) => patchGrade({ vignetteAmount })} />
          <GradeSlider label="Midpoint" value={grade.vignetteMidpoint ?? 50} min={0} max={100} onChange={(vignetteMidpoint) => patchGrade({ vignetteMidpoint })} />
          <GradeSlider label="Roundness" value={grade.vignetteRoundness ?? 0} min={-100} max={100} onChange={(vignetteRoundness) => patchGrade({ vignetteRoundness })} />
          <GradeSlider label="Feather" value={grade.vignetteFeather ?? 70} min={0} max={100} onChange={(vignetteFeather) => patchGrade({ vignetteFeather })} />
        </div>
      </details>
      )}

      {status && <div role="status" className="rounded border border-[#2D3D50] bg-[#121D29] px-2.5 py-2 text-[9px] leading-4 text-[#A9BDD5]">{status}</div>}
      <div className="flex items-center gap-1 text-[9px] text-[#778496]"><SlidersHorizontal className="h-3 w-3" />Lumetri grades are clip-based and saved with the project.</div>
    </div>
  );
};

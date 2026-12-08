import React from 'react';
import type { GradientFill, GradientStop } from '../types/editor';

export interface GradientEditorProps {
  label: string;
  value?: GradientFill;
  fallbackStart: string;
  fallbackEnd: string;
  onChange: (value: GradientFill | undefined) => void;
}

const clamp01 = (value: number) => Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));

export function gradientToCss(value: GradientFill): string {
  const stops = [...value.stops].sort((a, b) => a.offset - b.offset);
  const repeats = value.repeat ? Math.max(2, Math.min(16, Math.round(value.repeatCount ?? 4))) : 1;
  let previewStops: GradientStop[] = stops;
  if (value.type === 'reflected') {
    previewStops = [
      ...stops.map((stop) => ({ ...stop, offset: clamp01(stop.offset) * 0.5 })),
      ...[...stops].reverse().map((stop) => ({ ...stop, offset: 0.5 + (1 - clamp01(stop.offset)) * 0.5 })),
    ];
  }
  if (repeats > 1) {
    previewStops = Array.from({ length: repeats }, (_, cycle) =>
      previewStops.map((stop) => ({ ...stop, offset: (cycle + clamp01(stop.offset)) / repeats }))
    ).flat();
  }
  const cssStops = previewStops.map((stop) => {
    const opacity = clamp01(stop.opacity ?? 1);
    const color = opacity < 0.999 && /^#[0-9a-f]{6}$/i.test(stop.color)
      ? `color-mix(in srgb, ${stop.color} ${Math.round(opacity * 100)}%, transparent)`
      : stop.color;
    return `${color} ${Math.round(clamp01(stop.offset) * 100)}%`;
  }).join(', ');
  const prefix = value.repeat ? 'repeating-' : '';
  const centerX = Math.max(0, Math.min(100, value.centerX ?? 50));
  const centerY = Math.max(0, Math.min(100, value.centerY ?? 50));
  if (value.type === 'radial') return `${prefix}radial-gradient(ellipse at ${centerX}% ${centerY}%, ${cssStops})`;
  if (value.type === 'conic') return `${prefix}conic-gradient(from ${value.angle ?? 0}deg at ${centerX}% ${centerY}%, ${cssStops})`;
  return `${prefix}linear-gradient(${value.angle ?? 0}deg, ${cssStops})`;
}

export const GradientEditor: React.FC<GradientEditorProps> = ({
  label, value, fallbackStart, fallbackEnd, onChange,
}) => {
  const [colorDrafts, setColorDrafts] = React.useState<Record<number, string>>({});
  React.useEffect(() => { setColorDrafts({}); }, [value]);

  const gradient: GradientFill = value ?? {
    type: 'linear',
    angle: 0,
    centerX: 50,
    centerY: 50,
    radius: 100,
    repeat: false,
    repeatCount: 4,
    stops: [
      { offset: 0, color: fallbackStart, opacity: 1 },
      { offset: 1, color: fallbackEnd, opacity: 1 },
    ],
  };
  const stops = [...(gradient.stops.length >= 2 ? gradient.stops : [
    { offset: 0, color: fallbackStart, opacity: 1 },
    { offset: 1, color: fallbackEnd, opacity: 1 },
  ])].sort((a, b) => a.offset - b.offset);
  const update = (patch: Partial<GradientFill>) => onChange({ ...gradient, ...patch });
  const updateStop = (index: number, patch: Partial<GradientStop>) => {
    const next = stops.map((stop, stopIndex) => stopIndex === index
      ? {
          ...stop,
          ...patch,
          offset: clamp01(patch.offset ?? stop.offset),
          opacity: clamp01(patch.opacity ?? stop.opacity ?? 1),
        }
      : stop);
    update({ stops: next });
  };
  const addStop = () => {
    if (stops.length >= 16) return;
    let largestGap = -1;
    let offset = 0.5;
    let color = fallbackStart;
    for (let index = 0; index < stops.length - 1; index++) {
      const gap = stops[index + 1].offset - stops[index].offset;
      if (gap > largestGap) {
        largestGap = gap;
        offset = (stops[index].offset + stops[index + 1].offset) / 2;
        color = stops[index].color;
      }
    }
    update({ stops: [...stops, { offset, color, opacity: 1 }].sort((a, b) => a.offset - b.offset) });
  };

  return (
    <div className="rounded border border-[#303744] bg-[#11151C] p-2 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-semibold text-[#C8D5E6]">{label}</span>
        <button type="button" onClick={() => onChange(value ? undefined : gradient)}
          className={`rounded px-2 py-1 text-[9px] font-semibold ${value ? 'bg-[#3B294E] text-[#D9C4FF]' : 'bg-[#193A35] text-[#9FE6D3]'}`}>
          {value ? 'Use Solid' : 'Use Gradient'}
        </button>
      </div>
      {value && (
        <>
          <div className="h-9 rounded border border-[#3B4657]" style={{ background: gradientToCss(gradient) }} aria-label="Gradient preview" />
          <div className="flex items-center justify-between gap-2">
            <span className="text-[9px] text-[#8794A6]">{stops.length}/16 colour stops</span>
            <button type="button" onClick={addStop} disabled={stops.length >= 16}
              className="rounded border border-[#36557C] bg-[#17283B] px-2 py-1 text-[9px] font-semibold text-[#BFD8F6] disabled:opacity-40">+ Add Stop</button>
          </div>
          <div className="space-y-1.5">
            {stops.map((stop, index) => (
              <div key={index} className="rounded border border-[#2D3847] bg-[#0E141C] p-2 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[9px] font-semibold text-[#B9C8DA]">Stop {index + 1}</span>
                  {stops.length > 2 && (
                    <button type="button" onClick={() => update({ stops: stops.filter((_, stopIndex) => stopIndex !== index) })}
                      aria-label={`Remove gradient stop ${index + 1}`}
                      className="rounded px-1.5 py-0.5 text-[9px] text-[#E59AA3] hover:bg-[#352027]">Remove</button>
                  )}
                </div>
                <div className="grid grid-cols-[auto_minmax(0,1fr)_72px] items-center gap-2">
                  <input type="color" aria-label={`Gradient stop ${index + 1} color`}
                    value={/^#[0-9a-f]{6}$/i.test(stop.color) ? stop.color : '#FFFFFF'}
                    onChange={(event) => updateStop(index, { color: event.target.value.toUpperCase() })}
                    className="h-7 w-9 cursor-pointer rounded border border-[#3B4657] bg-transparent" />
                  <input type="text" aria-label={`Gradient stop ${index + 1} HEX colour`} value={colorDrafts[index] ?? stop.color}
                    onChange={(event) => {
                      const draft = event.target.value.toUpperCase();
                      setColorDrafts((current) => ({ ...current, [index]: draft }));
                      if (/^#[0-9A-F]{6}$/.test(draft) || /^#[0-9A-F]{3}$/.test(draft)) {
                        updateStop(index, { color: draft });
                      }
                    }}
                    onBlur={() => setColorDrafts((current) => { const next = { ...current }; delete next[index]; return next; })}
                    spellCheck={false} maxLength={7}
                    className="min-w-0 rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 font-mono text-[9px] text-white" />
                  <label className="text-[8px] text-[#8393A8]">Position %
                    <input type="number" min={0} max={100} step={0.1}
                      value={(clamp01(stop.offset) * 100).toFixed(1)}
                      onChange={(event) => updateStop(index, { offset: Number(event.target.value) / 100 })}
                      className="mt-0.5 w-full rounded border border-[#303744] bg-[#0C1015] px-1 py-1 font-mono text-[9px] text-white" />
                  </label>
                </div>
                <label className="flex items-center gap-2 text-[8px] text-[#8393A8]">
                  <span className="w-16 shrink-0">Opacity · {Math.round((stop.opacity ?? 1) * 100)}%</span>
                  <input type="range" min={0} max={100} step={1} value={Math.round((stop.opacity ?? 1) * 100)}
                    onChange={(event) => updateStop(index, { opacity: Number(event.target.value) / 100 })}
                    className="w-full accent-[#8B5CF6]" />
                </label>
              </div>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="text-[9px] text-[#8794A6]">Gradient Type
              <select value={gradient.type}
                onChange={(event) => update({ type: event.target.value as GradientFill['type'] })}
                className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-2 py-1.5 text-[10px] text-white">
                <option value="linear">Linear</option>
                <option value="radial">Radial</option>
                <option value="conic">Conic / Angular</option>
                <option value="reflected">Reflected Linear</option>
              </select>
            </label>
            <label className="text-[9px] text-[#8794A6]">Angle · {Math.round(gradient.angle ?? 0)}°
              <input type="number" min={-360} max={360} step={0.1} value={gradient.angle ?? 0}
                onChange={(event) => update({ angle: Number(event.target.value) })}
                className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-2 py-1.5 font-mono text-[10px] text-white" />
            </label>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <label className="text-[9px] text-[#8794A6]">Center X %
              <input type="number" min={0} max={100} step={0.5} value={gradient.centerX ?? 50}
                onChange={(event) => update({ centerX: Number(event.target.value) })}
                className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-2 py-1.5 font-mono text-[10px] text-white" />
            </label>
            <label className="text-[9px] text-[#8794A6]">Center Y %
              <input type="number" min={0} max={100} step={0.5} value={gradient.centerY ?? 50}
                onChange={(event) => update({ centerY: Number(event.target.value) })}
                className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-2 py-1.5 font-mono text-[10px] text-white" />
            </label>
            <label className="text-[9px] text-[#8794A6]">Radius %
              <input type="number" min={1} max={200} step={1} value={gradient.radius ?? 100}
                onChange={(event) => update({ radius: Number(event.target.value) })}
                className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-2 py-1.5 font-mono text-[10px] text-white" />
            </label>
          </div>
          <div className="flex items-center gap-2 rounded border border-[#2D3847] bg-[#0E141C] px-2 py-1.5">
            <input id={`gradient-repeat-${label.replace(/[^a-z0-9]/gi, '-')}`} type="checkbox"
              checked={Boolean(gradient.repeat)} onChange={(event) => update({ repeat: event.target.checked })}
              className="accent-[#60A5FA]" />
            <label htmlFor={`gradient-repeat-${label.replace(/[^a-z0-9]/gi, '-')}`} className="flex-1 text-[9px] text-[#B9C8DA]">Repeat gradient</label>
            {gradient.repeat && (
              <label className="flex items-center gap-1 text-[8px] text-[#8794A6]">Cycles
                <input type="number" min={2} max={16} step={1} value={gradient.repeatCount ?? 4}
                  onChange={(event) => update({ repeatCount: Math.max(2, Math.min(16, Number(event.target.value) || 2)) })}
                  className="w-12 rounded border border-[#303744] bg-[#0C1015] px-1 py-1 font-mono text-[9px] text-white" />
              </label>
            )}
          </div>
        </>
      )}
    </div>
  );
};

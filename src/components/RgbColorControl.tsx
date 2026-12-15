import React, { useEffect, useState } from 'react';
import { Pipette, Copy } from 'lucide-react';

interface RgbColorControlProps {
  label: string;
  value?: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  compact?: boolean;
  mixed?: boolean;
}

function normalizeHex(value?: string): string {
  if (!value || value.trim().toLowerCase() === 'transparent') return '#FFFFFF';
  const trimmed = value.trim();
  if (/^#[0-9a-f]{6}$/i.test(trimmed)) return trimmed.toUpperCase();
  if (/^#[0-9a-f]{8}$/i.test(trimmed)) return trimmed.slice(0, 7).toUpperCase();
  if (/^#[0-9a-f]{3}$/i.test(trimmed) || /^#[0-9a-f]{4}$/i.test(trimmed)) {
    return ('#' + trimmed.slice(1, 4).split('').map((part) => part + part).join('')).toUpperCase();
  }
  const rgb = trimmed.match(/^rgba?\(\s*([\d.]+)(%)?\s*,\s*([\d.]+)(%)?\s*,\s*([\d.]+)(%)?/i);
  if (rgb) {
    const channels = [Number(rgb[1]) * (rgb[2] ? 2.55 : 1), Number(rgb[3]) * (rgb[4] ? 2.55 : 1), Number(rgb[5]) * (rgb[6] ? 2.55 : 1)];
    return ('#' + channels.map((part) => Math.max(0, Math.min(255, Math.round(part))).toString(16).padStart(2, '0')).join('')).toUpperCase();
  }

  // Let the browser parse CSS named colours, HSL/HSLA and modern colour syntax.
  if (typeof document !== 'undefined') {
    const context = document.createElement('canvas').getContext('2d');
    if (context) {
      context.fillStyle = '#010203';
      context.fillStyle = trimmed;
      const parsed = context.fillStyle;
      if (parsed !== '#010203' || trimmed.toLowerCase() === '#010203') {
        if (/^#[0-9a-f]{6}$/i.test(parsed)) return parsed.toUpperCase();
        const channels = parsed.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
        if (channels) {
          return ('#' + channels.slice(1, 4).map((part) => Number(part).toString(16).padStart(2, '0')).join('')).toUpperCase();
        }
      }
    }
  }
  return '#FFFFFF';
}

function toChannels(hex: string) {
  return {
    r: Number.parseInt(hex.slice(1, 3), 16),
    g: Number.parseInt(hex.slice(3, 5), 16),
    b: Number.parseInt(hex.slice(5, 7), 16),
  };
}

function fromChannels(r: number, g: number, b: number) {
  return '#' + [r, g, b].map((value) => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, '0')).join('').toUpperCase();
}

export const RgbColorControl: React.FC<RgbColorControlProps> = ({
  label,
  value,
  onChange,
  disabled = false,
  compact = false,
  mixed = false,
}) => {
  const hex = normalizeHex(value);
  const [hexDraft, setHexDraft] = useState(hex);
  useEffect(() => setHexDraft(mixed ? '' : hex), [hex, mixed]);
  const channels = toChannels(hex);
  const updateChannel = (channel: 'r' | 'g' | 'b', nextValue: number) => {
    const next = { ...channels, [channel]: Math.max(0, Math.min(255, Math.round(nextValue))) };
    onChange(fromChannels(next.r, next.g, next.b));
  };
  const pickScreenColor = async () => {
    type EyeDropperResult = { sRGBHex: string };
    type EyeDropperInstance = { open: () => Promise<EyeDropperResult> };
    type EyeDropperConstructor = new () => EyeDropperInstance;
    const EyeDropperApi = (window as Window & { EyeDropper?: EyeDropperConstructor }).EyeDropper;
    if (!EyeDropperApi) return;
    try {
      const result = await new EyeDropperApi().open();
      if (/^#[0-9a-f]{6}$/i.test(result.sRGBHex)) {
        setHexDraft(result.sRGBHex.toUpperCase());
        onChange(result.sRGBHex.toUpperCase());
      }
    } catch {
      // Escape cancels the system colour sampling tool.
    }
  };
  const copyHex = () => {
    void navigator.clipboard?.writeText(hex).catch(() => undefined);
  };

  return (
    <div className={`min-w-0 rounded border border-[#303744] bg-[#11151C] ${compact ? 'p-1.5 space-y-1' : 'p-2 space-y-1.5'} ${disabled ? 'opacity-50' : ''}`}>
      <div className="flex min-w-0 items-center gap-1.5">
        <span className="min-w-0 flex-1 truncate text-[10px] font-medium text-[#C8D5E6]">{label}</span>
        {mixed && <span className="shrink-0 rounded border border-[#7895B9]/30 bg-[#24364D] px-1 py-0.5 text-[7px] font-bold tracking-wider text-[#C6DFFF]">MIXED</span>}
        <input
          type="color"
          aria-label={`${label} color swatch`}
          value={hex}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value.toUpperCase())}
          className="h-6 w-8 shrink-0 cursor-pointer rounded border border-[#344255] bg-transparent disabled:cursor-not-allowed"
        />
        {!compact && (
          <>
            <input
              type="text"
              aria-label={`${label} HEX color`}
              value={mixed ? '' : hexDraft}
              placeholder={mixed ? 'Mixed' : undefined}
              disabled={disabled}
              maxLength={7}
              spellCheck={false}
              onChange={(event) => {
                const next = event.target.value.trim().toUpperCase();
                setHexDraft(next);
                const candidate = next.startsWith('#') ? next : `#${next}`;
                if (/^#[0-9A-F]{6}$/.test(candidate)) onChange(candidate);
              }}
              onBlur={() => setHexDraft(hex)}
              className="w-[82px] min-w-0 rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 font-mono-tabular text-[9px] text-[#DCE6F3] disabled:cursor-not-allowed"
            />
            <button type="button" onClick={pickScreenColor} disabled={disabled || !(window as Window & { EyeDropper?: unknown }).EyeDropper}
              title="Pick a colour from anywhere on screen" aria-label={`Sample ${label} from screen`}
              className="rounded border border-[#344255] bg-[#182332] p-1.5 text-[#A7C7EE] hover:bg-[#263B55] disabled:cursor-not-allowed disabled:opacity-35">
              <Pipette className="h-3 w-3" />
            </button>
            <button type="button" onClick={copyHex} disabled={disabled}
              title="Copy HEX value" aria-label={`Copy ${label} HEX value`}
              className="rounded border border-[#344255] bg-[#182332] p-1.5 text-[#91A1B6] hover:text-white disabled:opacity-35">
              <Copy className="h-3 w-3" />
            </button>
          </>
        )}
      </div>
      {!compact && (
        <div className="flex items-center gap-1.5">
          <span className="text-[8px] text-[#74849A]">Quick</span>
          {['#FFFFFF', '#000000', '#38BDF8', '#A78BFA', '#F472B6', '#F59E0B', '#22C55E', '#EF4444'].map((color) => (
            <button key={color} type="button" onClick={() => { setHexDraft(color); onChange(color); }}
              title={color} aria-label={`Set ${label} to ${color}`}
              className={`h-4 w-4 rounded-full border ${hex === color ? 'border-white ring-1 ring-[#60A5FA]' : 'border-[#58677B]'}`}
              style={{ backgroundColor: color }} />
          ))}
        </div>
      )}
      <div className="grid grid-cols-3 gap-1">
        {(['r', 'g', 'b'] as const).map((channel) => (
          <label key={channel} className="flex min-w-0 items-center gap-1 text-[8px] font-semibold uppercase text-[#7F8DA1]">
            <span>{channel}</span>
            <input
              type="number"
              min={0}
              max={255}
              step={1}
              value={channels[channel]}
              disabled={disabled}
              aria-label={`${label} ${channel.toUpperCase()} value`}
              onChange={(event) => {
                const next = event.currentTarget.valueAsNumber;
                if (Number.isFinite(next)) updateChannel(channel, next);
              }}
              className="w-full min-w-0 rounded border border-[#303744] bg-[#0C1015] px-1 py-1 text-right font-mono-tabular text-[9px] text-[#DCE6F3] disabled:cursor-not-allowed"
            />
          </label>
        ))}
      </div>
    </div>
  );
};

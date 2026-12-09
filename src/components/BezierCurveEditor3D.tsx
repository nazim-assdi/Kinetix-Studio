import React from 'react';
import { Check, X } from 'lucide-react';

export type BezierPoints = [number, number, number, number];

interface BezierCurveEditor3DProps {
  isOpen: boolean;
  points: BezierPoints;
  onChange: (points: BezierPoints) => void;
  onApply: () => void;
  onClose: () => void;
}

export const BezierCurveEditor3D: React.FC<BezierCurveEditor3DProps> = ({
  isOpen, points, onChange, onApply, onClose,
}) => {
  if (!isOpen) return null;
  const [x1, y1, x2, y2] = points;
  const mapX = (value: number) => 30 + value * 300;
  const mapY = (value: number) => 250 - value * 200;
  const curve = `M 30 250 C ${mapX(x1)} ${mapY(y1)}, ${mapX(x2)} ${mapY(y2)}, 330 50`;
  const update = (index: number, value: number) => {
    const next: BezierPoints = [...points] as BezierPoints;
    next[index] = value;
    onChange(next);
  };

  return (
    <div className="fixed inset-0 z-[170] flex items-center justify-center bg-black/65 p-4" role="dialog" aria-modal="true" aria-label="3D animation Bezier curve editor">
      <div className="w-[min(620px,94vw)] overflow-hidden rounded-xl border border-[#3C4B60] bg-[#101925] shadow-2xl">
        <header className="flex items-center justify-between border-b border-[#2A394C] px-3 py-2.5">
          <div>
            <div className="text-xs font-semibold text-[#E5EDF8]">3D Bezier Easing Editor</div>
            <div className="text-[9px] text-[#8295AC]">Interpolation easing for transform keyframe segments</div>
          </div>
          <button type="button" onClick={onClose} className="rounded p-1.5 text-[#A5B5C9] hover:bg-[#2B3746]"><X className="h-4 w-4" /></button>
        </header>
        <div className="grid grid-cols-[1fr_180px] gap-4 p-4">
          <div className="rounded-lg border border-[#2A3B50] bg-[#0B131E] p-2">
            <svg viewBox="0 0 360 280" className="h-auto w-full" role="img" aria-label="Bezier easing curve">
              {Array.from({ length: 5 }, (_, index) => (
                <g key={index}>
                  <line x1={30 + index * 75} y1="50" x2={30 + index * 75} y2="250" stroke="#26374B" strokeWidth="1" />
                  <line x1="30" y1={50 + index * 50} x2="330" y2={50 + index * 50} stroke="#26374B" strokeWidth="1" />
                </g>
              ))}
              <path d="M 30 250 L 330 50" fill="none" stroke="#53677F" strokeDasharray="4 4" strokeWidth="1.2" />
              <path d={'M 30 250 L ' + mapX(x1) + ' ' + mapY(y1) + ' M 330 50 L ' + mapX(x2) + ' ' + mapY(y2)} fill="none" stroke="#D19B60" strokeWidth="1.5" />
              <path d={curve} fill="none" stroke="#8FC4FF" strokeWidth="3" strokeLinecap="round" />
              <circle cx={mapX(x1)} cy={mapY(y1)} r="5" fill="#D19B60" />
              <circle cx={mapX(x2)} cy={mapY(y2)} r="5" fill="#D19B60" />
              <circle cx="30" cy="250" r="4" fill="#8FC4FF" />
              <circle cx="330" cy="50" r="4" fill="#8FC4FF" />
              <text x="30" y="268" fill="#71869F" fontSize="9">0</text>
              <text x="324" y="268" fill="#71869F" fontSize="9">1</text>
              <text x="8" y="54" fill="#71869F" fontSize="9">1</text>
              <text x="8" y="252" fill="#71869F" fontSize="9">0</text>
            </svg>
          </div>
          <div className="space-y-3">
            <div className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[#879CB5]">Control Points</div>
            {([
              ['X1', 0, 0, 1, 0.01],
              ['Y1', 1, -1, 2, 0.01],
              ['X2', 2, 0, 1, 0.01],
              ['Y2', 3, -1, 2, 0.01],
            ] as [string, number, number, number, number][]).map(([label, index, min, max, step]) => (
              <label key={label} className="block text-[10px] text-[#9DB0C6]">{label} · {points[index].toFixed(2)}
                <input type="range" min={min} max={max} step={step} value={points[index]}
                  onChange={(event) => update(index, Number(event.target.value))}
                  className="mt-1 w-full accent-[#8FC4FF]" />
              </label>
            ))}
            <div className="border-t border-[#2B3A4C] pt-2 text-[9px] leading-4 text-[#778BA3]">The curve is applied to the interpolation segment starting at each transform keyframe.</div>
          </div>
        </div>
        <footer className="flex items-center justify-between border-t border-[#2A394C] px-3 py-2">
          <button type="button" onClick={() => onChange([0.42, 0, 0.58, 1])} className="rounded border border-[#34465A] px-2.5 py-1.5 text-[10px] text-[#B8C8DA] hover:bg-[#243247]">Reset Smooth</button>
          <div className="flex gap-2">
            <button type="button" onClick={onClose} className="rounded border border-[#34465A] px-3 py-1.5 text-[10px] text-[#B8C8DA] hover:bg-[#243247]">Cancel</button>
            <button type="button" onClick={onApply} className="flex items-center gap-1 rounded border border-[#477DAE] bg-[#1C3B5B] px-3 py-1.5 text-[10px] font-semibold text-[#E5F1FF] hover:bg-[#28527A]"><Check className="h-3 w-3" />Apply Curve</button>
          </div>
        </footer>
      </div>
    </div>
  );
};

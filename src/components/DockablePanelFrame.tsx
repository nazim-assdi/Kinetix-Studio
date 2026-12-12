import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Grip, Maximize2, Minimize2, RotateCcw } from 'lucide-react';

export interface PanelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type StudioPanelId = 'controls' | 'text' | 'shape' | 'project' | 'preview' | 'timeline';

interface DockablePanelFrameProps {
  panelId: StudioPanelId;
  title: string;
  rect: PanelRect;
  zIndex: number;
  onRectChange: (rect: PanelRect) => void;
  onFocus: () => void;
  onReset: () => void;
  children: React.ReactNode;
}

export const DockablePanelFrame: React.FC<DockablePanelFrameProps> = ({
  panelId,
  title,
  rect,
  zIndex,
  onRectChange,
  onFocus,
  onReset,
  children,
}) => {
  const activePointer = useRef<number | null>(null);
  const panelElementRef = useRef<HTMLElement | null>(null);
  const pointerOverPanel = useRef(false);
  const restoreRectRef = useRef<PanelRect | null>(null);
  const [isMaximized, setIsMaximized] = useState(false);
  const [previewRect, setPreviewRect] = useState<PanelRect | null>(null);
  const displayRect = previewRect ?? rect;
  const panelStage = panelElementRef.current?.closest('[data-studio-stage="true"]') as HTMLElement | null;
  const stageWidth = panelStage?.clientWidth ?? window.innerWidth;
  const resizeWidthFromRight = panelId === 'project' ||
    ((panelId === 'controls' || panelId === 'text' || panelId === 'shape') && rect.x < stageWidth / 2);

  const toggleMaximize = useCallback(() => {
    const stage = panelElementRef.current?.closest('[data-studio-stage="true"]') as HTMLElement | null;
    if (!stage) return;
    onFocus();
    if (isMaximized) {
      if (restoreRectRef.current) onRectChange(restoreRectRef.current);
      restoreRectRef.current = null;
      setIsMaximized(false);
      return;
    }
    restoreRectRef.current = { ...rect };
    onRectChange({
      x: 8,
      y: 8,
      w: Math.max(160, stage.clientWidth - 16),
      h: Math.max(140, stage.clientHeight - 16),
    });
    setIsMaximized(true);
  }, [isMaximized, onFocus, onRectChange, rect]);

  useEffect(() => {
    const handlePanelMaximizeShortcut = (event: KeyboardEvent) => {
      if (!pointerOverPanel.current || (event.code !== 'Backquote' && event.key !== '`' && event.key !== '~')) return;
      if (event.ctrlKey || event.altKey || event.metaKey) return;
      const target = event.target;
      if (target instanceof HTMLElement &&
        (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
      event.preventDefault();
      toggleMaximize();
    };
    window.addEventListener('keydown', handlePanelMaximizeShortcut);
    return () => window.removeEventListener('keydown', handlePanelMaximizeShortcut);
  }, [toggleMaximize]);

  const startPointerAction = (
    event: React.PointerEvent<HTMLElement>,
    mode: 'move' | 'resize' | 'resize-width' | 'resize-width-right'
  ) => {
    if (event.button !== 0 || activePointer.current !== null) return;
    event.preventDefault();
    event.stopPropagation();
    onFocus();
    activePointer.current = event.pointerId;

    const stage = event.currentTarget.closest('[data-studio-stage="true"]') as HTMLElement | null;
    const stageWidth = Math.max(1, stage?.clientWidth ?? window.innerWidth);
    const stageHeight = Math.max(1, stage?.clientHeight ?? window.innerHeight);
    const minPanelWidth = Math.min(160, Math.max(120, stageWidth - 16));
    const minPanelHeight = Math.min(140, Math.max(110, stageHeight - 16));
    const startX = event.clientX;
    const startY = event.clientY;
    const origin = { ...rect };
    let finalRect = origin;

    const cleanup = () => {
      onRectChange(finalRect);
      setPreviewRect(null);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', cleanup);
      window.removeEventListener('pointercancel', cleanup);
      activePointer.current = null;
    };

    const move = (pointerEvent: PointerEvent) => {
      if (pointerEvent.pointerId !== event.pointerId) return;
      const dx = pointerEvent.clientX - startX;
      const dy = pointerEvent.clientY - startY;

      if (mode === 'move') {
        const nextX = Math.max(80 - origin.w, Math.min(stageWidth - 80, origin.x + dx));
        const nextY = Math.max(0, Math.min(stageHeight - 56, origin.y + dy));
        finalRect = { ...origin, x: Math.round(nextX), y: Math.round(nextY) };
        setPreviewRect(finalRect);
        return;
      }

      if (mode === 'resize-width-right') {
        const maxWidth = Math.max(minPanelWidth, stageWidth - origin.x - 8);
        finalRect = {
          ...origin,
          w: Math.round(Math.max(minPanelWidth, Math.min(maxWidth, origin.w + dx))),
        };
        setPreviewRect(finalRect);
        return;
      }

      if (mode === 'resize-width') {
        const rightEdge = origin.x + origin.w;
        const maxWidth = Math.max(minPanelWidth, rightEdge - 8);
        const minDelta = origin.w - maxWidth;
        const maxDelta = origin.w - minPanelWidth;
        const delta = Math.max(minDelta, Math.min(maxDelta, dx));
        finalRect = {
          ...origin,
          x: Math.round(origin.x + delta),
          w: Math.round(origin.w - delta),
        };
        setPreviewRect(finalRect);
        return;
      }
      const maxWidth = Math.max(minPanelWidth, stageWidth - origin.x - 8);
      const maxHeight = Math.max(minPanelHeight, stageHeight - origin.y - 8);
      finalRect = {
        ...origin,
        w: Math.round(Math.max(minPanelWidth, Math.min(maxWidth, origin.w + dx))),
        h: Math.round(Math.max(minPanelHeight, Math.min(maxHeight, origin.h + dy))),
      };
      setPreviewRect(finalRect);
    };

    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', cleanup, { once: true });
    window.addEventListener('pointercancel', cleanup, { once: true });
  };

  return (
    <section
      ref={panelElementRef}
      data-panel-id={panelId}
      aria-label={title}
      onMouseEnter={() => { pointerOverPanel.current = true; }}
      onMouseLeave={() => { pointerOverPanel.current = false; }}
      onPointerDown={onFocus}
      style={{
        position: 'absolute',
        left: displayRect.x,
        top: displayRect.y,
        width: displayRect.w,
        height: displayRect.h,
        zIndex,
      }}
      className="kinetix-dock-panel flex min-h-0 min-w-0 flex-col overflow-hidden rounded-md border border-[#343B49] bg-[#181A1F] shadow-[0_12px_36px_rgba(0,0,0,0.38)]"
    >
      <header
        onPointerDown={(event) => startPointerAction(event, 'move')}
        title="Drag to move · Hover and press ~ to maximize or restore"
        className="kinetix-dock-panel-header h-7 shrink-0 flex items-center gap-2 border-b border-[#343B49] bg-[#20242C] px-2 text-[10px] font-semibold uppercase tracking-wide text-[#C8CDD6] cursor-move select-none"
      >
        <Grip className="h-3.5 w-3.5 text-[#8D95A5]" />
        <span className="min-w-0 flex-1 truncate">{title}</span>
        <button
          type="button"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            toggleMaximize();
          }}
          title={isMaximized ? 'Restore panel size (~)' : 'Maximize panel (~)'}
          aria-label={isMaximized ? `Restore ${title} panel` : `Maximize ${title} panel`}
          aria-pressed={isMaximized}
          className="rounded p-1 text-[#A9BBD3] hover:bg-[#343B49] hover:text-white"
        >
          {isMaximized ? <Minimize2 className="h-3 w-3" /> : <Maximize2 className="h-3 w-3" />}
        </button>
        <button
          type="button"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            restoreRectRef.current = null;
            setIsMaximized(false);
            onReset();
          }}
          title="Restore this panel's default position and size"
          aria-label={`Reset ${title} panel layout`}
          className="rounded p-1 text-[#8993A4] hover:bg-[#343B49] hover:text-white"
        >
          <RotateCcw className="h-3 w-3" />
        </button>
      </header>
      <div className="kinetix-dock-panel-content min-h-0 min-w-0 flex flex-1 flex-col overflow-hidden bg-[#14161A]">
        {children}
      </div>
      {(panelId === 'project' || panelId === 'controls' || panelId === 'text' || panelId === 'shape') && (
        <div
          role="separator"
          aria-label={`Resize ${title} panel width`}
          aria-orientation="vertical"
          onPointerDown={(event) => startPointerAction(event, resizeWidthFromRight ? 'resize-width-right' : 'resize-width')}
          title="Drag to adjust panel width"
          className={`absolute top-1/2 z-30 h-16 w-1.5 -translate-y-1/2 cursor-ew-resize touch-none bg-[#66758B]/65 hover:bg-[#8FB6E9] ${resizeWidthFromRight ? 'right-0 rounded-l' : 'left-0 rounded-r'}`}
        />
      )}
      <div
        role="separator"
        aria-label={`Resize ${title} panel`}
        aria-orientation="horizontal"
        onPointerDown={(event) => startPointerAction(event, 'resize')}
        title="Drag to resize this panel"
        className="absolute bottom-0 right-0 z-30 h-4 w-4 cursor-nwse-resize touch-none"
      >
        <svg viewBox="0 0 16 16" className="h-4 w-4 text-[#7B8798]" aria-hidden="true">
          <path d="M15 3v12H3" fill="none" stroke="currentColor" strokeWidth="1.4" />
          <path d="M15 8L8 15" fill="none" stroke="currentColor" strokeWidth="1.4" opacity=".65" />
        </svg>
      </div>
    </section>
  );
};

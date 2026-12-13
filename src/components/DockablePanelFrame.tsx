import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Grip, Maximize2, Minimize2, RotateCcw, X } from 'lucide-react';

export interface PanelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type StudioPanelId = 'controls' | 'text' | 'shape' | 'project' | 'preview' | 'timeline';
export type DockDropZone = 'center' | 'left' | 'right' | 'top' | 'bottom';
export interface DockTabItem { id: string; title: string; }

interface DockablePanelFrameProps {
  panelId: StudioPanelId;
  title: string;
  rect: PanelRect;
  zIndex: number;
  onRectChange: (rect: PanelRect) => void;
  onFocus: () => void;
  onReset: () => void;
  dockPanelId?: string;
  tabs?: DockTabItem[];
  activeDockPanelId?: string;
  isDockTabActive?: boolean;
  onSelectDockTab?: (panelId: string) => void;
  onDockPanelDrop?: (sourcePanelId: string, targetPanelId: string, zone: DockDropZone) => void;
  onUndockDockPanel?: (panelId: string) => void;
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
  dockPanelId = panelId,
  tabs = [],
  activeDockPanelId = dockPanelId,
  isDockTabActive = true,
  onSelectDockTab,
  onDockPanelDrop,
  onUndockDockPanel,
  children,
}) => {
  const activePointer = useRef<number | null>(null);
  const [dropZone, setDropZone] = useState<DockDropZone | null>(null);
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
      onDragOver={(event) => {
        if (!Array.from(event.dataTransfer.types).includes('application/x-kinetix-panel')) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        const bounds = event.currentTarget.getBoundingClientRect();
        const x = event.clientX - bounds.left;
        const y = event.clientY - bounds.top;
        const edgeX = Math.max(48, Math.min(112, bounds.width * 0.23));
        const edgeY = Math.max(42, Math.min(88, bounds.height * 0.23));
        let next: DockDropZone = 'center';
        if (x < edgeX) next = 'left';
        else if (x > bounds.width - edgeX) next = 'right';
        else if (y < edgeY) next = 'top';
        else if (y > bounds.height - edgeY) next = 'bottom';
        setDropZone(next);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropZone(null);
      }}
      onDrop={(event) => {
        const sourcePanelId = event.dataTransfer.getData('application/x-kinetix-panel');
        if (!sourcePanelId) return;
        event.preventDefault();
        event.stopPropagation();
        const bounds = event.currentTarget.getBoundingClientRect();
        const x = event.clientX - bounds.left;
        const y = event.clientY - bounds.top;
        const edgeX = Math.max(48, Math.min(112, bounds.width * 0.23));
        const edgeY = Math.max(42, Math.min(88, bounds.height * 0.23));
        let zone: DockDropZone = 'center';
        if (x < edgeX) zone = 'left';
        else if (x > bounds.width - edgeX) zone = 'right';
        else if (y < edgeY) zone = 'top';
        else if (y > bounds.height - edgeY) zone = 'bottom';
        onDockPanelDrop?.(sourcePanelId, dockPanelId, zone);
        setDropZone(null);
      }}
      style={{
        position: 'absolute',
        left: displayRect.x,
        top: displayRect.y,
        width: displayRect.w,
        height: displayRect.h,
        zIndex,
        display: isDockTabActive ? 'flex' : 'none',
      }}
      className="kinetix-dock-panel flex min-h-0 min-w-0 flex-col overflow-hidden rounded-md border border-[#343B49] bg-[#181A1F] shadow-[0_12px_36px_rgba(0,0,0,0.38)]"
    >
      <header
        onPointerDown={(event) => {
          if ((event.target as HTMLElement).closest('[data-dock-tab="true"]')) return;
          startPointerAction(event, 'move');
        }}
        title="Drag empty header area to move · Drag a tab onto another panel to dock"
        className="kinetix-dock-panel-header h-8 min-h-8 shrink-0 flex items-center gap-1.5 border-b border-[#343B49] bg-[#20242C] px-2 text-[10px] font-semibold uppercase tracking-wide text-[#C8CDD6] select-none"
      >
        <Grip className="h-3.5 w-3.5 shrink-0 text-[#8D95A5]" />
        {tabs.length > 0 ? (
          <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                data-dock-tab="true"
                draggable
                onDragStart={(event) => {
                  event.dataTransfer.effectAllowed = 'move';
                  event.dataTransfer.setData('application/x-kinetix-panel', tab.id);
                  event.dataTransfer.setData('text/plain', tab.id);
                }}
                onClick={(event) => {
                  event.stopPropagation();
                  onSelectDockTab?.(tab.id);
                }}
                title={`Select ${tab.title} · Drag to dock`}
                aria-pressed={activeDockPanelId === tab.id}
                className={`group flex h-6 max-w-[180px] min-w-[56px] shrink-0 items-center gap-1 rounded-t px-2 text-[9px] normal-case tracking-normal transition-colors ${tabs.length === 1 ? 'cursor-grab border-0 bg-transparent text-[#C8D3E2] active:cursor-grabbing' : activeDockPanelId === tab.id ? 'border border-b-0 border-[#46658C] bg-[#151D29] text-[#DCEBFF]' : 'text-[#9AA9BD] hover:bg-[#2B3543] hover:text-white'}`}
              >
                <span className="min-w-0 flex-1 truncate">{tab.title}</span>
                {tabs.length > 1 && onUndockDockPanel && (
                  <span
                    role="button"
                    tabIndex={0}
                    title={`Detach ${tab.title} into its own panel`}
                    aria-label={`Detach ${tab.title} panel`}
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={(event) => {
                      event.stopPropagation();
                      onUndockDockPanel(tab.id);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        event.stopPropagation();
                        onUndockDockPanel(tab.id);
                      }
                    }}
                    className="rounded p-0.5 opacity-60 hover:bg-[#455268] hover:opacity-100"
                  >
                    <X className="h-2.5 w-2.5" />
                  </span>
                )}
              </button>
            ))}
          </div>
        ) : (
          <span className="min-w-0 flex-1 truncate text-[10px]">{title}</span>
        )}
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
      {dropZone && (
        <div className="pointer-events-none absolute inset-0 z-40 rounded-md border-2 border-[#7DB7FF] bg-[#3B82F6]/[0.06]">
          <div className={`absolute rounded border border-[#8CC2FF] bg-[#3B82F6]/25 ${dropZone === 'center' ? 'inset-[24%]' : dropZone === 'left' ? 'inset-y-0 left-0 w-[23%]' : dropZone === 'right' ? 'inset-y-0 right-0 w-[23%]' : dropZone === 'top' ? 'inset-x-0 top-0 h-[23%]' : 'inset-x-0 bottom-0 h-[23%]'}`} />
          <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded bg-[#0B1420]/90 px-2 py-1 text-[9px] font-bold uppercase tracking-wider text-[#DDEEFF]">
            {dropZone === 'center' ? 'Stack as tab' : `Dock ${dropZone}`}
          </span>
        </div>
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

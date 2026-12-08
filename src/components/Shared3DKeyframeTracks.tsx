import React, { useMemo, useState } from 'react';
import * as THREE from 'three';
import { ChevronDown, Cuboid, Diamond } from 'lucide-react';
import {
  applySharedSceneKeyframes,
  getSharedSceneChannelKeys,
  parseShared3DScene,
  removeSharedSceneChannelKeyframe,
  serializeShared3DScene,
  updateSharedSceneChannelKeyframe,
  upsertSharedSceneChannelKeyframe,
  type SharedScenePropertyKey,
  type SharedSceneTransformChannel,
  type SharedSceneChannelValueMap,
} from '../engine/shared3dScene';

type Easing = 'linear' | 'ease-in' | 'ease-out' | 'ease-in-out' | 'bezier';
type TransformProperty = SharedSceneTransformChannel;
type TrackKey = SharedScenePropertyKey<number | number[]>;

interface Props {
  document: string;
  selectedObjectId: string | null;
  playheadTime: number;
  onSelectObject: (id: string) => void;
  onSeek: (time: number) => void;
  onDocumentChange: (document: string) => void;
  pixelsPerSecond: number;
  scrollLeft: number;
  labelWidth: number;
  frameRate: number;
}

const PROPERTIES: Array<{ value: TransformProperty; label: string }> = [
  { value: 'positionX', label: 'Position X' },
  { value: 'positionY', label: 'Position Y' },
  { value: 'positionZ', label: 'Position Z' },
  { value: 'rotationX', label: 'Rotation X' },
  { value: 'rotationY', label: 'Rotation Y' },
  { value: 'rotationZ', label: 'Rotation Z' },
  { value: 'scale', label: 'Scale' },
];
const EASINGS: Array<{ value: Easing; label: string }> = [
  { value: 'linear', label: 'Linear' },
  { value: 'ease-in', label: 'Ease In' },
  { value: 'ease-out', label: 'Ease Out' },
  { value: 'ease-in-out', label: 'Easy Ease' },
  { value: 'bezier', label: 'Bezier' },
];

function readObjects(document: string) {
  const root = parseShared3DScene(document);
  if (!root) return [];
  const objects: Array<{
    id: string;
    name: string;
    tracks: Record<TransformProperty, TrackKey[]>;
  }> = [];
  root.traverse((object) => {
    if (object.userData.kinetixObject !== true) return;
    const id = String(object.userData.kinetixId ?? '');
    if (!id) return;
    objects.push({
      id,
      name: object.name || '3D Object',
      tracks: {
        positionX: getSharedSceneChannelKeys(object, 'positionX'),
        positionY: getSharedSceneChannelKeys(object, 'positionY'),
        positionZ: getSharedSceneChannelKeys(object, 'positionZ'),
        rotationX: getSharedSceneChannelKeys(object, 'rotationX'),
        rotationY: getSharedSceneChannelKeys(object, 'rotationY'),
        rotationZ: getSharedSceneChannelKeys(object, 'rotationZ'),
        scale: getSharedSceneChannelKeys(object, 'scale'),
      },
    });
  });
  return objects;
}

function findObject(root: THREE.Group, objectId: string): THREE.Object3D | null {
  let found: THREE.Object3D | null = null;
  root.traverse((object) => {
    if (String(object.userData.kinetixId ?? '') === objectId) found = object;
  });
  return found;
}

export const Shared3DKeyframeTracks: React.FC<Props> = ({
  document, selectedObjectId, playheadTime, onSelectObject, onSeek, onDocumentChange,
  pixelsPerSecond, scrollLeft, labelWidth, frameRate,
}) => {
  const [expanded, setExpanded] = useState(true);
  const [selectedKey, setSelectedKey] = useState<{
    objectId: string;
    time: number;
    property: TransformProperty;
  } | null>(null);
  const rows = useMemo(() => readObjects(document), [document]);
  const duration = Math.max(10, Math.ceil(Math.max(
    playheadTime,
    ...rows.flatMap((row) => PROPERTIES.flatMap((property) => row.tracks[property.value].map((key) => key.time))),
    0
  ) + 2));
  const activeId = selectedKey?.objectId ?? selectedObjectId;
  const selectedRow = rows.find((row) => row.id === activeId);
  const selectedTransformKey = selectedRow && selectedKey
    ? selectedRow.tracks[selectedKey.property].find((key) => Math.abs(key.time - selectedKey.time) < 0.015)
    : null;
  const selectedEasing = selectedTransformKey?.easing ?? 'bezier';
  const totalKeyframes = rows.reduce((sum, row) =>
    sum + PROPERTIES.reduce((trackSum, property) => trackSum + row.tracks[property.value].length, 0), 0);

  const updateEasing = (objectId: string, time: number, property: TransformProperty, easing: Easing) => {
    const root = parseShared3DScene(document);
    if (!root) return;
    const object = findObject(root, objectId);
    if (!object) return;
    const existing = getSharedSceneChannelKeys(object, property).find((key) => Math.abs(key.time - time) <= 0.015);
    if (!existing) return;
    updateSharedSceneChannelKeyframe(object, time, property, {
      easing,
      bezier: easing === 'bezier' ? existing.bezier ?? [0.42, 0, 0.58, 1] : existing.bezier,
    });
    onDocumentChange(serializeShared3DScene(root));
  };

  const moveKey = (objectId: string, property: TransformProperty, oldTime: number, nextTime: number) => {
    const root = parseShared3DScene(document);
    if (!root) return false;
    const object = findObject(root, objectId);
    if (!object) return false;
    const keys = getSharedSceneChannelKeys(object, property);
    const moving = keys.find((key) => Math.abs(key.time - oldTime) <= 0.015);
    if (!moving || keys.some((key) =>
      Math.abs(key.time - nextTime) <= 0.015 && Math.abs(key.time - oldTime) > 0.015
    )) return false;
    removeSharedSceneChannelKeyframe(object, oldTime, property);
    upsertSharedSceneChannelKeyframe(
      object,
      nextTime,
      property,
      moving.value as SharedSceneChannelValueMap[typeof property]
    );
    updateSharedSceneChannelKeyframe(object, nextTime, property, {
      easing: moving.easing,
      bezier: moving.bezier,
    });
    onDocumentChange(serializeShared3DScene(root));
    return true;
  };

  const createKey = (objectId: string, property: TransformProperty, time: number) => {
    const sampleRoot = parseShared3DScene(document);
    if (!sampleRoot) return;
    applySharedSceneKeyframes(sampleRoot, time);
    const sampleObject = findObject(sampleRoot, objectId);
    if (!sampleObject) return;

    const value: SharedSceneChannelValueMap[typeof property] = (
      property === 'positionX' ? sampleObject.position.x
        : property === 'positionY' ? sampleObject.position.y
          : property === 'positionZ' ? sampleObject.position.z
            : property === 'rotationX' ? THREE.MathUtils.radToDeg(sampleObject.rotation.x)
              : property === 'rotationY' ? THREE.MathUtils.radToDeg(sampleObject.rotation.y)
                : property === 'rotationZ' ? THREE.MathUtils.radToDeg(sampleObject.rotation.z)
                  : sampleObject.scale.toArray()
    ) as SharedSceneChannelValueMap[typeof property];

    const root = parseShared3DScene(document);
    if (!root) return;
    const object = findObject(root, objectId);
    if (!object) return;
    upsertSharedSceneChannelKeyframe(object, time, property, value);
    onDocumentChange(serializeShared3DScene(root));
    onSelectObject(objectId);
    setSelectedKey({ objectId, time, property });
    onSeek(time);
  };

  const deleteKey = (objectId: string, property: TransformProperty, time: number) => {
    const root = parseShared3DScene(document);
    if (!root) return;
    const object = findObject(root, objectId);
    if (!object || !removeSharedSceneChannelKeyframe(object, time, property)) return;
    onDocumentChange(serializeShared3DScene(root));
    setSelectedKey(null);
  };

  const beginKeyDrag = (
    event: React.PointerEvent<HTMLButtonElement>,
    objectId: string,
    time: number,
    property: TransformProperty
  ) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    onSelectObject(objectId);
    setSelectedKey({ objectId, time, property });
    const startX = event.clientX;
    let currentTime = time;
    const move = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== event.pointerId) return;
      const next = Math.max(0, Math.min(duration,
        Math.round((time + (moveEvent.clientX - startX) / pixelsPerSecond) * frameRate) / frameRate
      ));
      if (Math.abs(next - currentTime) < 0.5 / frameRate) return;
      currentTime = next;
      setSelectedKey({ objectId, time: next, property });
    };
    const up = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== event.pointerId) return;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      if (Math.abs(currentTime - time) > 0.0001) {
        if (moveKey(objectId, property, time, currentTime)) onSeek(currentTime);
        else setSelectedKey({ objectId, time, property });
      } else onSeek(time);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  if (!document.trim() || rows.length === 0) return null;
  return (
    <div className="shrink-0 border-b border-[#29384A] bg-[#101923]">
      <div className="flex h-7 items-center gap-2 border-b border-[#253346] px-3">
        <button type="button" onClick={() => setExpanded((value) => !value)}
          className="flex items-center gap-1 text-[9px] font-bold uppercase tracking-[0.1em] text-[#9BC7FF]">
          <ChevronDown className={'h-3 w-3 transition-transform ' + (expanded ? '' : '-rotate-90')} />
          <Cuboid className="h-3 w-3" /> Shared 3D Objects
        </button>
        <span className="text-[9px] text-[#70869F]">
          {rows.length} objects · {totalKeyframes} independent keys
        </span>
        {selectedTransformKey && selectedKey && (
          <div className="ml-auto flex items-center gap-1">
            <span className="text-[8px] text-[#8499B1]">{selectedKey.property} easing</span>
            <select
              aria-label={selectedKey.property + ' easing'}
              value={selectedEasing}
              onChange={(event) => updateEasing(
                selectedKey.objectId,
                selectedKey.time,
                selectedKey.property,
                event.target.value as Easing
              )}
              className="h-5 rounded border border-[#3B506A] bg-[#182638] px-1 text-[9px] text-[#D4E5F8] outline-none"
            >
              {EASINGS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
          </div>
        )}
      </div>
      {expanded && (
        <div className="max-h-[220px] overflow-y-auto">
          {rows.map((row) => (
            <div key={row.id} className="border-b border-[#263548] last:border-b-0">
              <div className="flex h-5 items-center border-b border-[#1E2A38] bg-[#131F2C]">
                <button type="button" onClick={() => onSelectObject(row.id)} title={row.name}
                  className="flex h-full shrink-0 items-center truncate px-2 text-left text-[9px] font-semibold text-[#C6D6E8] hover:bg-[#21364D]"
                  style={{ width: labelWidth }}>
                  <span className="truncate">{row.name}</span>
                </button>
              </div>
              {PROPERTIES.map((property) => (
                <div key={property.value} className="flex h-[22px] border-b border-[#1E2A38] last:border-b-0">
                  <button type="button" onClick={() => onSelectObject(row.id)}
                    className="flex h-full shrink-0 items-center gap-1 border-r border-[#263548] px-2 text-left text-[9px] text-[#94ABC4] hover:bg-[#21364D]"
                    style={{ width: labelWidth }}>
                    <span className="text-[#68819C]">↳</span>
                    <span>{property.label}</span>
                    <span className="ml-auto text-[8px] text-[#68819C]">{row.tracks[property.value].length}</span>
                  </button>
                  <div className="relative min-w-0 flex-1 overflow-hidden"
                    onDoubleClick={(event) => {
                      if ((event.target as HTMLElement).closest('button')) return;
                      const rect = event.currentTarget.getBoundingClientRect();
                      const time = Math.max(0, Math.round(
                        ((event.clientX - rect.left + scrollLeft) / pixelsPerSecond) * frameRate
                      ) / frameRate);
                      createKey(row.id, property.value, time);
                    }}>
                    <div className="absolute inset-0"
                      style={{
                        backgroundImage: 'linear-gradient(to right, #263548 1px, transparent 1px)',
                        backgroundSize: pixelsPerSecond + 'px 100%',
                        backgroundPositionX: -scrollLeft,
                      }}>
                      {Array.from({ length: duration + 1 }, (_, second) => (
                        <div key={second} className="absolute inset-y-0 border-l border-[#263548]"
                          style={{ left: second * pixelsPerSecond - scrollLeft }} />
                      ))}
                      {row.tracks[property.value].map((key) => {
                        const isSelected = selectedKey?.objectId === row.id
                          && selectedKey.property === property.value
                          && Math.abs(selectedKey.time - key.time) < 0.015;
                        return (
                          <button key={key.time} type="button"
                            aria-label={row.name + ' ' + property.label + ' keyframe at ' + key.time.toFixed(2) + ' seconds'}
                            onPointerDown={(event) => beginKeyDrag(event, row.id, key.time, property.value)}
                            onKeyDown={(event) => {
                              if (event.key === 'Delete' || event.key === 'Backspace') {
                                event.preventDefault();
                                deleteKey(row.id, property.value, key.time);
                              }
                            }}
                            onContextMenu={(event) => {
                              event.preventDefault();
                              deleteKey(row.id, property.value, key.time);
                            }}
                            title={key.time.toFixed(3) + 's · ' + property.label + ' · ' + (key.easing ?? 'bezier')
                              + ' · Drag to retime only this sub-track · Double-click empty lane to add'}
                            style={{ left: key.time * pixelsPerSecond - scrollLeft - 5 }}
                            className={[
                              'absolute top-[5px] z-10 h-3 w-3 rotate-45 border cursor-ew-resize',
                              isSelected
                                ? 'border-white bg-[#A78BFA] shadow-[0_0_8px_rgba(167,139,250,.75)]'
                                : 'border-[#91B9E8] bg-[#477FB8]',
                            ].join(' ')}>
                            <Diamond className="sr-only" />
                          </button>
                        );
                      })}
                      <div className="pointer-events-none absolute inset-y-0 w-px bg-[#E5A94B]"
                        style={{ left: playheadTime * pixelsPerSecond - scrollLeft }} />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

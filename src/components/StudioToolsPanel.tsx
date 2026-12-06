import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Camera, Circle, Clapperboard, MonitorUp, Pause, Play, Plug, Radio, StopCircle, Video, Wand2, Star, Upload, Download, Trash2 } from 'lucide-react';
import type { MotionPresetItem, ProjectAsset, TextLayerProps, TimelineClip, TimelineTrack } from '../types/editor';
import { MEGA_CATALOG } from '../data/megaCatalog';
import { TextDesignShelf } from './TextDesignShelf';
import type { TextDesignPreset } from '../data/textDesigns';
import { KINETIX_EFFECT_SDK_VERSION, listRegisteredEffectPlugins } from '../engine/effectPlugins';

export interface UserMotionTemplate {
  id: string;
  name: string;
  sourceKind: TimelineClip['kind'];
  sourceDuration: number;
  transform: TimelineClip['transform'];
  keyframes: TimelineClip['keyframes'];
  effects: TimelineClip['effects'];
  speedRamp?: TimelineClip['speedRamp'];
  textMotion?: Pick<TextLayerProps, 'animator' | 'animatorIntensity' | 'animatorDuration' | 'textPathMode' | 'textPathRadius' | 'textPathAmplitude' | 'textPathData'>;
}

interface StudioToolsPanelProps {
  assets: ProjectAsset[];
  tracks: TimelineTrack[];
  selectedClip: TimelineClip | null;
  playheadTime: number;
  onAddAssetToTimeline: (asset: ProjectAsset) => void;
  onCreateMultiCamera: (assets: ProjectAsset[], offsets?: Record<string, number>) => void;
  onActivateMultiCameraAngle: (trackId: string) => void;
  onApplyMotionPreset: (item: MotionPresetItem, targetClipId?: string | null) => void;
  onPreviewMotionPreset: (item: MotionPresetItem | null) => void;
  onApplyUserMotionTemplate: (template: UserMotionTemplate, targetClipId: string) => void;
  onApplyEssentialGraphic: (props: Partial<TextLayerProps>) => void;
  onChangeDockTab: (tab: 'bin') => void;
}

type StudioSection = 'templates' | 'graphics' | 'record' | 'multicam' | 'immersive' | 'plugins';

const buttonClass = 'rounded-md border border-[#344255] bg-[#17202C] px-3 py-2 text-[10px] font-semibold text-[#DCE8F7] hover:border-[#5B8DEF] hover:bg-[#20314A] disabled:cursor-not-allowed disabled:opacity-40';

const ImmersiveVideoViewer: React.FC<{ src: string; title: string }> = ({ src, title }) => {
  const hostRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [stereoMode, setStereoMode] = useState<'mono' | 'sbs' | 'over-under'>('mono');
  const [fieldOfView, setFieldOfView] = useState(78);
  const fieldOfViewRef = useRef(78);
  const stereoModeRef = useRef<'mono' | 'sbs' | 'over-under'>('mono');
  const yawRef = useRef(0);
  const pitchRef = useRef(0);
  const [playing, setPlaying] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [error, setError] = useState('');

  useEffect(() => {
    const host = hostRef.current;
    if (!host || !src) return;
    let renderer: THREE.WebGLRenderer | null = null;
    let frameId = 0;
    let resizeObserver: ResizeObserver | null = null;
    let disposed = false;
    let detachPointerListeners: (() => void) | null = null;
    const video = document.createElement('video');
    video.src = src;
    video.crossOrigin = 'anonymous';
    video.muted = true;
    video.loop = true;
    video.playsInline = true;
    video.preload = 'auto';
    const syncDuration = () => setDuration(Number.isFinite(video.duration) ? video.duration : 0);
    const syncTime = () => setCurrentTime(Number.isFinite(video.currentTime) ? video.currentTime : 0);
    video.addEventListener('loadedmetadata', syncDuration);
    video.addEventListener('durationchange', syncDuration);
    video.addEventListener('timeupdate', syncTime);
    videoRef.current = video;

    let texture: THREE.VideoTexture | null = null;
    let leftTexture: THREE.VideoTexture | null = null;
    let rightTexture: THREE.VideoTexture | null = null;
    let geometry: THREE.SphereGeometry | null = null;
    let monoMaterial: THREE.MeshBasicMaterial | null = null;
    let leftMaterial: THREE.MeshBasicMaterial | null = null;
    let rightMaterial: THREE.MeshBasicMaterial | null = null;
    let monoMesh: THREE.Mesh | null = null;
    let leftMesh: THREE.Mesh | null = null;
    let rightMesh: THREE.Mesh | null = null;
    let scene: THREE.Scene | null = null;
    let camera: THREE.PerspectiveCamera | null = null;
    let leftCamera: THREE.PerspectiveCamera | null = null;
    let rightCamera: THREE.PerspectiveCamera | null = null;
    let dragging = false;
    let lastX = 0;
    let lastY = 0;

    try {
      renderer = new THREE.WebGLRenderer({ antialias: false, alpha: false, powerPreference: 'low-power' });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25));
      renderer.setClearColor('#070A10');
      renderer.domElement.className = 'h-full w-full touch-none cursor-grab active:cursor-grabbing';
      renderer.domElement.setAttribute('aria-label', stereoModeRef.current === 'mono' ? '360 degree video preview' : 'Stereoscopic 360 video preview');
      host.appendChild(renderer.domElement);

      scene = new THREE.Scene();
      camera = new THREE.PerspectiveCamera(78, 1, 0.1, 1000);
      leftCamera = camera.clone();
      rightCamera = camera.clone();
      geometry = new THREE.SphereGeometry(300, 32, 20);
      geometry.scale(-1, 1, 1);
      texture = new THREE.VideoTexture(video);
      texture.colorSpace = THREE.SRGBColorSpace;
      leftTexture = texture.clone();
      leftTexture.repeat.set(0.5, 1);
      leftTexture.offset.set(0, 0);
      rightTexture = texture.clone();
      rightTexture.repeat.set(0.5, 1);
      rightTexture.offset.set(0.5, 0);
      monoMaterial = new THREE.MeshBasicMaterial({ map: texture, side: THREE.FrontSide });
      leftMaterial = new THREE.MeshBasicMaterial({ map: leftTexture, side: THREE.FrontSide });
      rightMaterial = new THREE.MeshBasicMaterial({ map: rightTexture, side: THREE.FrontSide });
      monoMesh = new THREE.Mesh(geometry, monoMaterial);
      leftMesh = new THREE.Mesh(geometry, leftMaterial);
      rightMesh = new THREE.Mesh(geometry, rightMaterial);
      scene.add(monoMesh, leftMesh, rightMesh);
      setError('');

      const resize = () => {
        if (!renderer || !host) return;
        const width = Math.max(1, host.clientWidth);
        const height = Math.max(1, host.clientHeight);
        renderer.setSize(width, height, false);
        if (camera) { camera.aspect = width / height; camera.updateProjectionMatrix(); }
        if (leftCamera) { leftCamera.aspect = (width / 2) / height; leftCamera.updateProjectionMatrix(); }
        if (rightCamera) { rightCamera.aspect = (width / 2) / height; rightCamera.updateProjectionMatrix(); }
      };
      resizeObserver = new ResizeObserver(resize);
      resizeObserver.observe(host);
      resize();

      const canvas = renderer.domElement;
      const onPointerDown = (event: PointerEvent) => {
        dragging = true; lastX = event.clientX; lastY = event.clientY;
        canvas.setPointerCapture(event.pointerId);
      };
      const onPointerMove = (event: PointerEvent) => {
        if (!dragging) return;
        yawRef.current -= (event.clientX - lastX) * 0.0045;
        pitchRef.current = Math.max(-1.45, Math.min(1.45, pitchRef.current + (event.clientY - lastY) * 0.0045));
        lastX = event.clientX; lastY = event.clientY;
      };
      const onPointerUp = () => { dragging = false; };
      canvas.addEventListener('pointerdown', onPointerDown);
      canvas.addEventListener('pointermove', onPointerMove);
      canvas.addEventListener('pointerup', onPointerUp);
      canvas.addEventListener('pointercancel', onPointerUp);
      detachPointerListeners = () => {
        canvas.removeEventListener('pointerdown', onPointerDown);
        canvas.removeEventListener('pointermove', onPointerMove);
        canvas.removeEventListener('pointerup', onPointerUp);
        canvas.removeEventListener('pointercancel', onPointerUp);
      };

      const draw = () => {
        if (disposed || !renderer || !scene || !camera || !leftCamera || !rightCamera) return;
        const width = Math.max(1, host.clientWidth);
        const height = Math.max(1, host.clientHeight);
        camera.fov = fieldOfViewRef.current;
        leftCamera.fov = fieldOfViewRef.current;
        rightCamera.fov = fieldOfViewRef.current;
        camera.updateProjectionMatrix();
        leftCamera.updateProjectionMatrix();
        rightCamera.updateProjectionMatrix();
        camera.rotation.order = 'YXZ';
        camera.rotation.set(pitchRef.current, yawRef.current, 0);
        leftCamera.rotation.copy(camera.rotation);
        rightCamera.rotation.copy(camera.rotation);
        leftCamera.position.set(-0.032, 0, 0);
        rightCamera.position.set(0.032, 0, 0);
        const mode = stereoModeRef.current;
        renderer.setScissorTest(false);
        if (mode === 'mono') {
          if (monoMesh) monoMesh.visible = true;
          if (leftMesh) leftMesh.visible = false;
          if (rightMesh) rightMesh.visible = false;
          renderer.setViewport(0, 0, width, height);
          renderer.render(scene, camera);
        } else {
          if (monoMesh) monoMesh.visible = false;
          if (leftMesh) leftMesh.visible = true;
          if (rightMesh) rightMesh.visible = false;
          renderer.setScissorTest(true);
          if (mode === 'sbs') {
            leftTexture?.repeat.set(0.5, 1);
            leftTexture?.offset.set(0, 0);
            rightTexture?.repeat.set(0.5, 1);
            rightTexture?.offset.set(0.5, 0);
            const half = Math.floor(width / 2);
            renderer.setViewport(0, 0, half, height);
            renderer.setScissor(0, 0, half, height);
            renderer.render(scene, leftCamera);
            if (leftMesh) leftMesh.visible = false;
            if (rightMesh) rightMesh.visible = true;
            renderer.setViewport(half, 0, width - half, height);
            renderer.setScissor(half, 0, width - half, height);
            renderer.render(scene, rightCamera);
          } else {
            leftTexture?.repeat.set(1, 0.5);
            leftTexture?.offset.set(0, 0.5);
            rightTexture?.repeat.set(1, 0.5);
            rightTexture?.offset.set(0, 0);
            const half = Math.floor(height / 2);
            renderer.setViewport(0, half, width, height - half);
            renderer.setScissor(0, half, width, height - half);
            renderer.render(scene, leftCamera);
            if (leftMesh) leftMesh.visible = false;
            if (rightMesh) rightMesh.visible = true;
            renderer.setViewport(0, 0, width, half);
            renderer.setScissor(0, 0, width, half);
            renderer.render(scene, rightCamera);
          }
          renderer.setScissorTest(false);
        }
        frameId = window.requestAnimationFrame(draw);
      };
      void video.play().then(() => { if (!disposed) setPlaying(true); }).catch(() => {
        if (!disposed) setError('Video playback is blocked. Use the Play control to start the preview.');
      });
      frameId = window.requestAnimationFrame(draw);

    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'WebGL preview could not start.');
    }

    return () => {
      disposed = true;
      detachPointerListeners?.();
      window.cancelAnimationFrame(frameId);
      resizeObserver?.disconnect();
      renderer?.dispose();
      geometry?.dispose();
      monoMaterial?.dispose();
      leftMaterial?.dispose();
      rightMaterial?.dispose();
      texture?.dispose();
      leftTexture?.dispose();
      rightTexture?.dispose();
      video.pause();
      video.removeEventListener('loadedmetadata', syncDuration);
      video.removeEventListener('durationchange', syncDuration);
      video.removeEventListener('timeupdate', syncTime);
      video.removeAttribute('src');
      video.load();
      if (renderer?.domElement.parentElement === host) host.removeChild(renderer.domElement);
      videoRef.current = null;
    };
  }, [src]);

  useEffect(() => { fieldOfViewRef.current = fieldOfView; }, [fieldOfView]);
  const changeStereoMode = (mode: 'mono' | 'sbs' | 'over-under') => { stereoModeRef.current = mode; setStereoMode(mode); };
  const resetView = () => { yawRef.current = 0; pitchRef.current = 0; };

  const seekTo = (time: number) => {
    const video = videoRef.current;
    if (!video || !Number.isFinite(time)) return;
    video.currentTime = Math.max(0, Math.min(duration || time, time));
    setCurrentTime(video.currentTime);
  };
  const formatDuration = (time: number) => {
    const minutes = Math.floor(Math.max(0, time) / 60).toString().padStart(2, '0');
    const seconds = Math.floor(Math.max(0, time) % 60).toString().padStart(2, '0');
    return minutes + ':' + seconds;
  };

  const togglePlayback = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) { void video.play().then(() => setPlaying(true)).catch(() => setError('Could not play this video.')); }
    else { video.pause(); setPlaying(false); }
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-[10px] font-semibold text-[#E0EAF7]">{title}</div>
          <div className="text-[9px] text-[#8394AA]">Equirectangular 360° source · drag to look around</div>
        </div>
        <div className="flex flex-wrap gap-1">
          <button type="button" className={buttonClass} onClick={() => changeStereoMode('mono')} aria-pressed={stereoMode === 'mono'}>360° Mono</button>
          <button type="button" className={buttonClass} onClick={() => changeStereoMode('sbs')} aria-pressed={stereoMode === 'sbs'}>SBS</button>
          <button type="button" className={buttonClass} onClick={() => changeStereoMode('over-under')} aria-pressed={stereoMode === 'over-under'}>Top/Bottom</button>
          <button type="button" className={buttonClass} onClick={resetView}>Reset View</button>
          <button type="button" className={buttonClass} onClick={togglePlayback} aria-label={playing ? 'Pause immersive video' : 'Play immersive video'}>
            {playing ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
          </button>
        </div>
      </div>
      <div ref={hostRef} className="h-52 overflow-hidden rounded-lg border border-[#334155] bg-[#070A10]" />
      <label className="flex items-center gap-2 text-[9px] text-[#8FA0B5]">
        <span className="shrink-0">Field of View · {fieldOfView}°</span>
        <input type="range" min={55} max={110} step={1} value={fieldOfView}
          onChange={(event) => setFieldOfView(Number(event.target.value))}
          className="w-full accent-[#60A5FA]" />
      </label>
      <div className="flex items-center gap-2 text-[9px] text-[#8FA0B5]">
        <span className="shrink-0 font-mono">{formatDuration(currentTime)}</span>
        <input type="range" min={0} max={Math.max(0.01, duration)} step={0.01} value={Math.min(currentTime, Math.max(0.01, duration))}
          onChange={(event) => seekTo(Number(event.target.value))}
          disabled={!duration}
          aria-label="360 video playback position"
          className="w-full accent-[#60A5FA] disabled:opacity-35" />
        <span className="shrink-0 font-mono">{formatDuration(duration)}</span>
      </div>
      {error && <p role="status" className="text-[9px] text-[#FBBF24]">{error}</p>}
      <p className="text-[9px] leading-4 text-[#74859B]">SBS expects left/right image halves; Top/Bottom expects the left-eye image in the upper half and right-eye image in the lower half. These modes preview pre-existing stereo sources and do not generate depth.</p>
    </div>
  );
};

export const StudioToolsPanel: React.FC<StudioToolsPanelProps> = ({
  assets, tracks, selectedClip, playheadTime, onAddAssetToTimeline, onCreateMultiCamera,
  onActivateMultiCameraAngle, onApplyMotionPreset, onPreviewMotionPreset, onApplyUserMotionTemplate, onApplyEssentialGraphic, onChangeDockTab,
}) => {
  const [section, setSection] = useState<StudioSection>('templates');
  const [templateSearch, setTemplateSearch] = useState('');
  const [templateLimit, setTemplateLimit] = useState(36);
  const [previewedMotionId, setPreviewedMotionId] = useState<string | null>(null);
  const [userMotionTemplates, setUserMotionTemplates] = useState<UserMotionTemplate[]>(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem('kinetix_user_motion_templates_v1') || '[]');
      return Array.isArray(saved) ? saved.filter((item): item is UserMotionTemplate =>
        Boolean(item && typeof item.id === 'string' && typeof item.name === 'string' &&
          typeof item.sourceDuration === 'number' && item.transform && item.keyframes && Array.isArray(item.effects))
      ) : [];
    } catch { return []; }
  });
  const [motionTemplateMessage, setMotionTemplateMessage] = useState('');
  const motionTemplateImportRef = useRef<HTMLInputElement>(null);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [favoriteMotionIds, setFavoriteMotionIds] = useState<string[]>(() => {
    try { const saved = JSON.parse(window.localStorage.getItem('kinetix_motion_template_favorites_v1') || '[]'); return Array.isArray(saved) ? saved.filter((value): value is string => typeof value === 'string') : []; }
    catch { return []; }
  });
  const [customGraphicTitle, setCustomGraphicTitle] = useState('YOUR NAME');
  const [customGraphicSubtitle, setCustomGraphicSubtitle] = useState('Creative Director');
  const [customGraphicColor, setCustomGraphicColor] = useState('#F8FAFC');
  const [includeAudio, setIncludeAudio] = useState(true);
  const [includeMicrophone, setIncludeMicrophone] = useState(false);
  const [recordFrameRate, setRecordFrameRate] = useState(30);
  const [recordQuality, setRecordQuality] = useState<'draft' | 'standard' | 'high'>('standard');
  const [recording, setRecording] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [recordTime, setRecordTime] = useState(0);
  const [captureError, setCaptureError] = useState('');
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const microphoneStreamRef = useRef<MediaStream | null>(null);
  const recordingStreamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const startAtRef = useRef(0);
  const pausedAtRef = useRef(0);
  const pausedDurationRef = useRef(0);
  const elapsedTimerRef = useRef<number | null>(null);
  const [selectedCameraIds, setSelectedCameraIds] = useState<string[]>([]);
  const [cameraOffsets, setCameraOffsets] = useState<Record<string, number>>({});
  const [multicamMessage, setMulticamMessage] = useState('');
  const [audioSyncRunning, setAudioSyncRunning] = useState(false);
  const [ofxScanning, setOfxScanning] = useState(false);
  const [ofxScanMessage, setOfxScanMessage] = useState('');
  const [ofxScanResult, setOfxScanResult] = useState<{
    plugins: Array<{ library: string; api: string; identifier: string; apiVersion: number; versionMajor: number; versionMinor: number }>;
    errors: string[];
    candidateCount: number;
    warning: string;
  } | null>(null);
  const [plugins] = useState(() => listRegisteredEffectPlugins());
  const videoAssets = assets.filter((asset) => asset.kind === 'video' && Boolean(asset.src));
  const motionTemplates = useMemo(() => MEGA_CATALOG.filter((item) => item.category === 'Animation'), []);
  const filteredMotionTemplates = useMemo(() => {
    const query = templateSearch.trim().toLowerCase();
    return motionTemplates.filter((item) =>
      (!favoritesOnly || favoriteMotionIds.includes(item.id)) &&
      (!query || [item.name, item.description, item.vendor].join(' ').toLowerCase().includes(query))
    );
  }, [motionTemplates, templateSearch, favoritesOnly, favoriteMotionIds]);

  const toggleMotionFavorite = (id: string) => setFavoriteMotionIds((current) => {
    const next = current.includes(id) ? current.filter((value) => value !== id) : [...current, id];
    try { window.localStorage.setItem('kinetix_motion_template_favorites_v1', JSON.stringify(next)); } catch { /* keep the session state */ }
    return next;
  });
  const visibleMotionTemplates = useMemo(() => filteredMotionTemplates.slice(0, templateLimit), [filteredMotionTemplates, templateLimit]);

  useEffect(() => {
    try { window.localStorage.setItem('kinetix_user_motion_templates_v1', JSON.stringify(userMotionTemplates.slice(0, 40))); }
    catch { setMotionTemplateMessage('Local storage is full. Export or delete some saved motion templates.'); }
  }, [userMotionTemplates]);

  const saveSelectedMotionTemplate = () => {
    if (!selectedClip || selectedClip.kind === 'audio') return;
    const name = window.prompt('Name this reusable animation template', selectedClip.name || 'My Motion Template');
    if (!name?.trim()) return;
    const textMotion = selectedClip.textProps ? {
      animator: selectedClip.textProps.animator,
      animatorIntensity: selectedClip.textProps.animatorIntensity,
      animatorDuration: selectedClip.textProps.animatorDuration,
      textPathMode: selectedClip.textProps.textPathMode,
      textPathRadius: selectedClip.textProps.textPathRadius,
      textPathAmplitude: selectedClip.textProps.textPathAmplitude,
      textPathData: selectedClip.textProps.textPathData,
    } : undefined;
    const template: UserMotionTemplate = {
      id: 'user_motion_' + Date.now().toString(36),
      name: name.trim().slice(0, 48),
      sourceKind: selectedClip.kind,
      sourceDuration: Math.max(0.05, selectedClip.duration),
      transform: structuredClone(selectedClip.transform),
      keyframes: structuredClone(selectedClip.keyframes ?? {}),
      effects: structuredClone(selectedClip.effects ?? []).slice(0, 32),
      speedRamp: selectedClip.speedRamp ? structuredClone(selectedClip.speedRamp) : undefined,
      textMotion,
    };
    setUserMotionTemplates((previous) => [template, ...previous.filter((item) => item.name.toLowerCase() !== template.name.toLowerCase())].slice(0, 40));
    setMotionTemplateMessage('Saved reusable motion template: ' + template.name);
  };

  const exportUserMotionTemplates = () => {
    const blob = new Blob([JSON.stringify({ version: 1, app: 'Kinetix Studio', templates: userMotionTemplates }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'kinetix-motion-templates.json';
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setMotionTemplateMessage('Custom motion templates exported.');
  };

  const importUserMotionTemplates = async (file?: File) => {
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as { templates?: unknown } | unknown[];
      const list = Array.isArray(parsed) ? parsed : parsed && typeof parsed === 'object' && 'templates' in parsed ? parsed.templates : [];
      if (!Array.isArray(list)) throw new Error('This file does not contain a motion template list.');
      const valid = list.filter((item): item is UserMotionTemplate =>
        Boolean(item && typeof item === 'object' &&
          typeof (item as UserMotionTemplate).id === 'string' &&
          typeof (item as UserMotionTemplate).name === 'string' &&
          typeof (item as UserMotionTemplate).sourceDuration === 'number' &&
          Number.isFinite((item as UserMotionTemplate).sourceDuration) &&
          (item as UserMotionTemplate).transform &&
          (item as UserMotionTemplate).keyframes &&
          Array.isArray((item as UserMotionTemplate).effects))
      );
      if (valid.length === 0) throw new Error('No valid custom motion templates were found.');
      setUserMotionTemplates((previous) => {
        const byId = new Map(previous.map((item) => [item.id, item]));
        valid.forEach((item) => byId.set(item.id, { ...item, id: 'imported_' + item.id }));
        return [...byId.values()].slice(-40);
      });
      setMotionTemplateMessage('Imported ' + valid.length + ' custom motion template(s).');
    } catch (error) {
      setMotionTemplateMessage(error instanceof Error ? error.message : 'Motion template import failed.');
    } finally {
      if (motionTemplateImportRef.current) motionTemplateImportRef.current.value = '';
    }
  };

  const cleanupStream = () => {
    recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
    recordingStreamRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    microphoneStreamRef.current?.getTracks().forEach((track) => track.stop());
    microphoneStreamRef.current = null;
    const audioContext = audioContextRef.current;
    audioContextRef.current = null;
    if (audioContext && audioContext.state !== 'closed') void audioContext.close().catch(() => undefined);
    if (elapsedTimerRef.current !== null) window.clearInterval(elapsedTimerRef.current);
    elapsedTimerRef.current = null;
  };

  const getElapsedRecordingSeconds = () => {
    const activePause = pausedAtRef.current > 0 ? Date.now() - pausedAtRef.current : 0;
    return Math.max(0, (Date.now() - startAtRef.current - pausedDurationRef.current - activePause) / 1000);
  };

  const togglePauseRecording = () => {
    const recorder = recorderRef.current;
    if (!recorder) return;
    if (recorder.state === 'recording') {
      recorder.pause();
      pausedAtRef.current = Date.now();
      setIsPaused(true);
    } else if (recorder.state === 'paused') {
      if (pausedAtRef.current > 0) pausedDurationRef.current += Date.now() - pausedAtRef.current;
      pausedAtRef.current = 0;
      recorder.resume();
      setIsPaused(false);
    }
  };

  const startRecording = async () => {
    if (!navigator.mediaDevices?.getDisplayMedia || typeof MediaRecorder === 'undefined') {
      setCaptureError('This browser does not support display recording. Use the Windows desktop build with a Chromium-based runtime.');
      return;
    }
    setCaptureError('');
    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: recordFrameRate, max: recordFrameRate } },
        audio: includeAudio,
      });
      streamRef.current = displayStream;
      chunksRef.current = [];
      const videoTracks = displayStream.getVideoTracks();
      if (videoTracks.length === 0) throw new Error('The selected display did not provide a video track.');

      let microphoneStream: MediaStream | null = null;
      if (includeMicrophone) {
        if (!navigator.mediaDevices.getUserMedia) throw new Error('Microphone capture is not available in this runtime.');
        microphoneStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
        microphoneStreamRef.current = microphoneStream;
      }

      const sourceAudioTracks = [...displayStream.getAudioTracks(), ...(microphoneStream?.getAudioTracks() ?? [])];
      const recordingStream = new MediaStream(videoTracks);
      if (sourceAudioTracks.length > 0) {
        const audioContext = new AudioContext();
        audioContextRef.current = audioContext;
        await audioContext.resume();
        const destination = audioContext.createMediaStreamDestination();
        for (const track of sourceAudioTracks) {
          const source = audioContext.createMediaStreamSource(new MediaStream([track]));
          source.connect(destination);
        }
        destination.stream.getAudioTracks().forEach((track) => recordingStream.addTrack(track));
      }
      recordingStreamRef.current = recordingStream;

      const mimeType = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
        .find((type) => MediaRecorder.isTypeSupported(type));
      const bitrate = recordQuality === 'draft' ? 2_500_000 : recordQuality === 'high' ? 10_000_000 : 5_000_000;
      const recorder = new MediaRecorder(recordingStream, {
        ...(mimeType ? { mimeType } : {}),
        videoBitsPerSecond: bitrate,
        audioBitsPerSecond: 160_000,
      });
      recorderRef.current = recorder;
      startAtRef.current = Date.now();
      pausedAtRef.current = 0;
      pausedDurationRef.current = 0;
      setIsPaused(false);
      recorder.ondataavailable = (event) => { if (event.data.size > 0) chunksRef.current.push(event.data); };
      recorder.onerror = () => setCaptureError('The screen recording stopped unexpectedly. Try Draft quality or 30 fps.');
      recorder.onstop = () => {
        const elapsed = Math.max(0.1, getElapsedRecordingSeconds());
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'video/webm' });
        if (blob.size > 0) {
          const url = URL.createObjectURL(blob);
          const settings = videoTracks[0]?.getSettings();
          const asset: ProjectAsset = {
            id: 'screen_record_' + Date.now().toString(36),
            name: 'Screen Recording · ' + new Date().toLocaleString(),
            kind: 'video',
            src: url,
            thumbnail: url,
            duration: elapsed,
            width: settings?.width ?? 1920,
            height: settings?.height ?? 1080,
          };
          onAddAssetToTimeline(asset);
          onChangeDockTab('bin');
          setCaptureError('');
        } else {
          setCaptureError('No recording data was captured.');
        }
        cleanupStream();
        setRecording(false);
        setIsPaused(false);
        setRecordTime(0);
      };
      videoTracks[0]?.addEventListener('ended', () => {
        if (recorder.state === 'recording') recorder.stop();
      }, { once: true });
      recorder.start(1000);
      setRecording(true);
      elapsedTimerRef.current = window.setInterval(() => setRecordTime(Math.floor(getElapsedRecordingSeconds())), 250);
    } catch (error) {
      cleanupStream();
      setRecording(false);
      setIsPaused(false);
      setCaptureError(error instanceof Error ? error.message : 'Screen capture permission was denied.');
    }
  };

  const stopRecording = () => {
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== 'inactive') recorder.stop();
  };

  useEffect(() => () => {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.onstop = null;
      recorderRef.current.stop();
    }
    cleanupStream();
  }, []);

  const toggleCamera = (id: string) => setSelectedCameraIds((current) =>
    current.includes(id) ? current.filter((item) => item !== id) : current.length >= 8 ? current : [...current, id]
  );

  const readAudioEnvelope = async (asset: ProjectAsset): Promise<{ envelope: number[]; windowSeconds: number }> => {
    if (!asset.src) throw new Error(asset.name + ' has no readable media URL.');
    const response = await fetch(asset.src);
    if (!response.ok) throw new Error('Could not read ' + asset.name + '.');
    const blob = await response.blob();
    if (!blob.size) throw new Error(asset.name + ' is empty.');
    if (blob.size > 16 * 1024 * 1024) throw new Error(asset.name + ' is larger than the 16 MB audio-sync limit.');
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Could not prepare ' + asset.name + ' for audio analysis.'));
      reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Unsupported media data.'));
      reader.readAsDataURL(blob);
    });
    const mediaBase64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
    const result = await fetch('/api/audio-sync-envelope', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mediaBase64 }),
    });
    const payload = await result.json() as { envelope?: number[]; windowSeconds?: number; error?: string };
    if (!result.ok || !Array.isArray(payload.envelope) || !payload.windowSeconds) {
      throw new Error(payload.error || 'Audio analysis failed for ' + asset.name + '.');
    }
    return { envelope: payload.envelope, windowSeconds: payload.windowSeconds };
  };

  const findAudioAlignment = (reference: number[], candidate: number[], windowSeconds: number) => {
    const onset = (values: number[]) => values.map((value, index) =>
      index === 0 ? 0 : Math.max(0, value - values[index - 1])
    );
    const a = onset(reference);
    const b = onset(candidate);
    const maxLag = Math.min(600, Math.floor(30 / windowSeconds), Math.max(0, Math.min(a.length, b.length) - 20));
    let best = { lag: 0, score: -1 };
    const scores: number[] = [];
    for (let lag = -maxLag; lag <= maxLag; lag++) {
      const startA = Math.max(0, -lag);
      const endA = Math.min(a.length, b.length - lag);
      const count = endA - startA;
      if (count < 20) continue;
      let sumA = 0, sumB = 0;
      for (let i = startA; i < endA; i++) { sumA += a[i]; sumB += b[i + lag]; }
      const meanA = sumA / count, meanB = sumB / count;
      let numerator = 0, varianceA = 0, varianceB = 0;
      for (let i = startA; i < endA; i++) {
        const da = a[i] - meanA, db = b[i + lag] - meanB;
        numerator += da * db;
        varianceA += da * da;
        varianceB += db * db;
      }
      const score = varianceA > 1e-10 && varianceB > 1e-10
        ? numerator / Math.sqrt(varianceA * varianceB)
        : -1;
      scores.push(score);
      if (score > best.score) best = { lag, score };
    }
    scores.sort((x, y) => x - y);
    const median = scores.length ? scores[Math.floor(scores.length / 2)] : -1;
    return {
      offset: -best.lag * windowSeconds,
      confidence: best.score,
      separation: best.score - median,
    };
  };

  const automaticallySyncCameras = async () => {
    const selected = selectedCameraIds.map((id) => videoAssets.find((asset) => asset.id === id))
      .filter((asset): asset is ProjectAsset => Boolean(asset));
    if (selected.length < 2 || audioSyncRunning) return;
    setAudioSyncRunning(true);
    setMulticamMessage('Extracting audio and matching waveform transients…');
    try {
      const reference = await readAudioEnvelope(selected[0]);
      const nextOffsets: Record<string, number> = { ...cameraOffsets, [selected[0].id]: 0 };
      const results: string[] = [];
      for (const asset of selected.slice(1)) {
        const candidate = await readAudioEnvelope(asset);
        const match = findAudioAlignment(reference.envelope, candidate.envelope, Math.max(reference.windowSeconds, candidate.windowSeconds));
        if (match.confidence < 0.28 || match.separation < 0.035 || !Number.isFinite(match.offset)) {
          results.push(asset.name + ': weak match — manual offset retained');
          continue;
        }
        const offset = Math.max(-30, Math.min(30, Number(match.offset.toFixed(2))));
        nextOffsets[asset.id] = offset;
        results.push(asset.name + ': ' + (offset >= 0 ? '+' : '') + offset.toFixed(2) + 's (' + Math.round(match.confidence * 100) + '% match)');
      }
      setCameraOffsets(nextOffsets);
      setMulticamMessage('Reference: ' + selected[0].name + ' · ' + results.join(' · '));
    } catch (error) {
      setMulticamMessage(error instanceof Error ? error.message : 'Automatic audio sync failed. Set offsets manually.');
    } finally {
      setAudioSyncRunning(false);
    }
  };

  const scanNativeOpenFxPlugins = async () => {
    if (ofxScanning) return;
    const desktopBridge = window.kinetixDesktop;
    if (!desktopBridge?.scanOpenFxPlugins) {
      setOfxScanMessage('Native OpenFX scanning is available in the packaged desktop build after the CMake worker is built.');
      return;
    }
    setOfxScanning(true);
    setOfxScanMessage('');
    try {
      const result = await desktopBridge.scanOpenFxPlugins();
      if (!result) {
        setOfxScanMessage('Scan cancelled.');
        return;
      }
      setOfxScanResult(result);
      setOfxScanMessage(result.plugins.length
        ? result.plugins.length + ' native plugin descriptor(s) discovered.'
        : 'No OpenFX plugin entry points were found in the selected folder.');
    } catch (error) {
      setOfxScanMessage(error instanceof Error ? error.message : 'Native OpenFX discovery failed.');
    } finally {
      setOfxScanning(false);
    }
  };

  const createMultiCamera = () => {
    const selected = selectedCameraIds.map((id) => videoAssets.find((asset) => asset.id === id)).filter((asset): asset is ProjectAsset => Boolean(asset));
    if (selected.length < 2) { setMulticamMessage('Select at least two video assets.'); return; }
    const offsets = Object.fromEntries(selected.map((asset) => [asset.id, Math.max(-30, Math.min(30, Number(cameraOffsets[asset.id] ?? 0)))]));
    onCreateMultiCamera(selected, offsets);
    setMulticamMessage(selected.length + ' camera angles added as parallel timeline tracks at ' + playheadTime.toFixed(2) + 's. Align audio by waveform before the final cut.');
    setSelectedCameraIds([]);
    setCameraOffsets({});
  };

  const cameraTracks = useMemo(() => tracks.filter((track) => track.kind === 'video' && track.name.startsWith('Camera Angle ')), [tracks]);
  useEffect(() => {
    if (section !== 'multicam') return;
    const switchAngle = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey ||
        target?.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName ?? '')) return;
      if (!/^[1-8]$/.test(event.key)) return;
      const track = cameraTracks[Number(event.key) - 1];
      if (!track) return;
      event.preventDefault();
      onActivateMultiCameraAngle(track.id);
    };
    window.addEventListener('keydown', switchAngle);
    return () => window.removeEventListener('keydown', switchAngle);
  }, [section, cameraTracks, onActivateMultiCameraAngle]);
  const activeClip = selectedClip?.kind === 'video' && selectedClip.src ? selectedClip : null;
  const tabs: { id: StudioSection; label: string; icon: React.ReactNode }[] = [
    { id: 'templates', label: 'Motion', icon: <Clapperboard className="h-3 w-3" /> },
    { id: 'graphics', label: 'Graphics', icon: <Wand2 className="h-3 w-3" /> },
    { id: 'record', label: 'Record', icon: <MonitorUp className="h-3 w-3" /> },
    { id: 'multicam', label: 'Multi-cam', icon: <Camera className="h-3 w-3" /> },
    { id: 'immersive', label: '360 / 3D', icon: <Radio className="h-3 w-3" /> },
    { id: 'plugins', label: 'Plugins', icon: <Plug className="h-3 w-3" /> },
  ];

  return (
    <div className="space-y-3" data-testid="studio-tools-panel">
      <div className="rounded-xl border border-[#334155] bg-gradient-to-br from-[#1D2938] to-[#141A23] p-3">
        <div className="flex items-center gap-2">
          <Clapperboard className="h-4 w-4 text-[#93C5FD]" />
          <div className="text-[11px] font-semibold text-[#E6EDF7]">Kinetix Studio Tools</div>
        </div>
        <p className="mt-1 text-[9px] leading-4 text-[#91A1B6]">Capture, multi-camera assembly, immersive preview and effect extension management</p>
      </div>

      <div className="grid grid-cols-3 gap-1">
        {tabs.map((tab) => (
          <button key={tab.id} type="button" onClick={() => setSection(tab.id)} aria-pressed={section === tab.id}
            className={`flex flex-col items-center gap-1 rounded-md border px-1 py-2 text-[9px] ${section === tab.id ? 'border-[#4C8CE8] bg-[#203653] text-white' : 'border-[#2D3745] bg-[#141A23] text-[#95A4B8] hover:text-white'}`}>
            {tab.icon}{tab.label}
          </button>
        ))}
      </div>

      {section === 'templates' && (
        <section className="space-y-3 rounded-lg border border-[#2B3542] bg-[#141A23] p-3">
          <div className="flex items-center gap-2"><Clapperboard className="h-4 w-4 text-[#60A5FA]" /><span className="text-[11px] font-semibold text-white">Motion Template Studio</span></div>
          <p className="text-[9px] leading-4 text-[#8D9CAF]">Browse reusable animation presets and apply them to the selected Timeline layer. For stack templates, open the Presets and Effect Templates shelves.</p>
          <input value={templateSearch} onChange={(event) => { setTemplateSearch(event.target.value); setTemplateLimit(36); }}
            placeholder="Search animation templates..." aria-label="Search motion templates"
            className="w-full rounded border border-[#344255] bg-[#0C121A] px-2.5 py-2 text-[10px] text-white outline-none focus:border-[#60A5FA]" />
          <div className="flex flex-wrap items-center justify-between gap-2 text-[9px] text-[#8294AA]">
            <span>{filteredMotionTemplates.length} matching · {favoriteMotionIds.length} favorites</span>
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={favoritesOnly} onChange={(event) => { setFavoritesOnly(event.target.checked); setTemplateLimit(36); }} /> Favorites only</label>
            <span>{visibleMotionTemplates.length} loaded</span>
          </div>
          {visibleMotionTemplates.length === 0 ? <p className="py-5 text-center text-[10px] text-[#8796A9]">No matching motion templates.</p> : (
            <div className="space-y-1.5">
              {visibleMotionTemplates.map((item) => (
                <div key={item.id} className="flex items-start gap-2 rounded-md border border-[#2D3745] bg-[#0F151E] p-2">
                  <span className="mt-0.5 h-7 w-1 shrink-0 rounded-full" style={{ backgroundColor: item.accentColor }} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[10px] font-semibold text-[#DCE8F7]">{item.name}</div>
                    <div className="mt-0.5 line-clamp-2 text-[9px] leading-4 text-[#8292A7]">{item.description}</div>
                    <div className="mt-1 text-[8px] text-[#64758B]">{item.vendor}</div>
                  </div>
                  <div className="flex shrink-0 flex-col gap-1">
                    <button type="button" onClick={() => toggleMotionFavorite(item.id)}
                      aria-label={favoriteMotionIds.includes(item.id) ? 'Remove template from favorites' : 'Add template to favorites'}
                      aria-pressed={favoriteMotionIds.includes(item.id)}
                      className={`rounded border px-2 py-1 text-[9px] ${favoriteMotionIds.includes(item.id) ? 'border-[#8B6B32] bg-[#352A18] text-[#F8D58A]' : 'border-[#344255] bg-[#121A25] text-[#8899AF] hover:text-white'}`}>
                      <Star className="h-3 w-3" fill={favoriteMotionIds.includes(item.id) ? 'currentColor' : 'none'} />
                    </button>
                    <button type="button" onClick={() => {
                      const nextId = previewedMotionId === item.id ? null : item.id;
                      setPreviewedMotionId(nextId);
                      onPreviewMotionPreset(nextId ? item : null);
                    }}
                      aria-pressed={previewedMotionId === item.id}
                      className={`rounded border px-2 py-1.5 text-[9px] font-semibold ${previewedMotionId === item.id ? 'border-[#8B6BCE] bg-[#302344] text-[#E7D6FF]' : 'border-[#344255] bg-[#131D29] text-[#A8C4E5] hover:bg-[#202E41]'}`}>
                      {previewedMotionId === item.id ? 'Clear' : 'Preview'}
                    </button>
                    <button type="button" disabled={!selectedClip || selectedClip.kind === 'audio'}
                      onClick={() => { onApplyMotionPreset(item, selectedClip?.id); if (previewedMotionId) { onPreviewMotionPreset(null); setPreviewedMotionId(null); } }}
                      className="rounded border border-[#36557C] bg-[#1A2B42] px-2 py-1.5 text-[9px] font-semibold text-[#BFDBFE] hover:bg-[#25436A] disabled:opacity-40">
                      Apply
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
          {visibleMotionTemplates.length < filteredMotionTemplates.length && (
            <button type="button" onClick={() => setTemplateLimit((current) => current + 36)} className={buttonClass}>Load 36 more</button>
          )}
          <div className="border-t border-[#2B3542] pt-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-[10px] font-semibold text-[#D7E4F4]">My Reusable Motion Templates</div>
                <div className="text-[8px] text-[#74869C]">{userMotionTemplates.length} saved on this PC · same layer type required</div>
              </div>
              <div className="flex gap-1">
                <input ref={motionTemplateImportRef} type="file" accept=".json,application/json" className="hidden"
                  onChange={(event) => void importUserMotionTemplates(event.target.files?.[0])} />
                <button type="button" onClick={() => motionTemplateImportRef.current?.click()} title="Import motion templates"
                  className="rounded border border-[#344255] bg-[#111A25] p-1.5 text-[#91A8C5] hover:text-white"><Upload className="h-3 w-3" /></button>
                <button type="button" onClick={exportUserMotionTemplates} disabled={userMotionTemplates.length === 0} title="Export motion templates"
                  className="rounded border border-[#344255] bg-[#111A25] p-1.5 text-[#91A8C5] hover:text-white disabled:opacity-35"><Download className="h-3 w-3" /></button>
              </div>
            </div>
            <button type="button" onClick={saveSelectedMotionTemplate} disabled={!selectedClip || selectedClip.kind === 'audio'}
              className="w-full rounded border border-[#3A5D76] bg-[#172B3A] px-3 py-2 text-[9px] font-semibold text-[#C5E5FF] hover:bg-[#213F55] disabled:opacity-40">
              + Save Selected Layer Animation
            </button>
            {userMotionTemplates.length > 0 && (
              <div className="max-h-52 space-y-1 overflow-y-auto">
                {userMotionTemplates.map((template) => {
                  const compatible = selectedClip?.kind === template.sourceKind;
                  return (
                    <div key={template.id} className="flex items-center gap-2 rounded border border-[#2D3A49] bg-[#0F161F] px-2 py-2">
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[9px] font-semibold text-[#DCE8F7]">{template.name}</div>
                        <div className="text-[8px] text-[#788BA1]">{template.sourceKind} · {template.effects.length} effects · {Object.values(template.keyframes).reduce((sum, frames) => sum + (frames?.length ?? 0), 0)} keyframes</div>
                      </div>
                      <button type="button" disabled={!compatible}
                        onClick={() => selectedClip && onApplyUserMotionTemplate(template, selectedClip.id)}
                        title={compatible ? 'Apply to selected layer' : 'Select a ' + template.sourceKind + ' layer'}
                        className="rounded border border-[#36557C] bg-[#1A2B42] px-2 py-1.5 text-[9px] font-semibold text-[#BFDBFE] disabled:opacity-35">Apply</button>
                      <button type="button" onClick={() => setUserMotionTemplates((previous) => previous.filter((item) => item.id !== template.id))}
                        aria-label={`Delete ${template.name}`} className="rounded border border-[#49343A] bg-[#281C22] p-1.5 text-[#E5A5AF]"><Trash2 className="h-3 w-3" /></button>
                    </div>
                  );
                })}
              </div>
            )}
            {motionTemplateMessage && <p role="status" className="text-[8px] leading-4 text-[#A7D7BE]">{motionTemplateMessage}</p>}
          </div>
          {!selectedClip && <p className="text-[9px] text-[#D6A96A]">Select a clip in the Timeline to apply an animation preset.</p>}
        </section>
      )}

      {section === 'graphics' && (
        <section className="space-y-3 rounded-lg border border-[#2B3542] bg-[#141A23] p-3">
          <div className="flex items-center gap-2"><Wand2 className="h-4 w-4 text-[#60A5FA]" /><span className="text-[11px] font-semibold text-white">Essential Graphics</span></div>
          <p className="text-[9px] leading-4 text-[#8D9CAF]">Editable title, lower-third and social graphic presets. Select a Text layer first, then apply a design; all text remains editable.</p>
          {selectedClip?.kind === 'text' ? (
            <>
              <div className="space-y-2 rounded-lg border border-[#344255] bg-[#0E151E] p-2.5">
                <div className="text-[9px] font-semibold uppercase tracking-[0.12em] text-[#8FA5C2]">Custom Lower Third Builder</div>
                <label className="block text-[9px] text-[#91A1B6]">Name / Main Title
                  <input value={customGraphicTitle} onChange={(event) => setCustomGraphicTitle(event.target.value)}
                    maxLength={80} className="mt-1 w-full rounded border border-[#344255] bg-[#0A1018] px-2 py-1.5 text-[10px] text-white" />
                </label>
                <label className="block text-[9px] text-[#91A1B6]">Role / Subtitle
                  <input value={customGraphicSubtitle} onChange={(event) => setCustomGraphicSubtitle(event.target.value)}
                    maxLength={100} className="mt-1 w-full rounded border border-[#344255] bg-[#0A1018] px-2 py-1.5 text-[10px] text-white" />
                </label>
                <div className="flex items-center gap-2">
                  <label className="flex flex-1 items-center gap-2 text-[9px] text-[#91A1B6]">Text / Accent
                    <input type="color" value={customGraphicColor} onChange={(event) => setCustomGraphicColor(event.target.value)}
                      className="h-7 w-10 cursor-pointer rounded border border-[#344255] bg-transparent" />
                  </label>
                  <button type="button" onClick={() => onApplyEssentialGraphic({
                    text: [customGraphicTitle.trim(), customGraphicSubtitle.trim()].filter(Boolean).join('\\n'),
                    fontSize: 42, fontWeight: 700, color: customGraphicColor,
                    align: 'left', letterSpacing: 0, lineHeight: 48,
                    backgroundEnabled: true, backgroundColor: 'rgba(9,15,25,0.86)',
                    backgroundPadding: 18, backgroundRadius: 10,
                    shadowEnabled: true, shadowColor: '#000000', shadowBlur: 12, shadowOpacity: 55,
                    strokeEnabled: false,
                  })}
                    disabled={!customGraphicTitle.trim() && !customGraphicSubtitle.trim()}
                    className="rounded bg-[#2563EB] px-3 py-2 text-[9px] font-semibold text-white disabled:opacity-40">Apply Lower Third</button>
                </div>
                <div className="rounded border border-[#334155] bg-[#0A1018] p-2.5" style={{ borderLeft: '3px solid ' + customGraphicColor }}>
                  <div className="text-[11px] font-bold" style={{ color: customGraphicColor }}>{customGraphicTitle || 'YOUR NAME'}</div>
                  <div className="mt-0.5 text-[9px] text-[#9BAAC0]">{customGraphicSubtitle || 'Role / Subtitle'}</div>
                </div>
              </div>
              <TextDesignShelf onApply={(preset: TextDesignPreset) => onApplyEssentialGraphic(preset.props)} />
            </>
          ) : (
            <div className="rounded-md border border-dashed border-[#3A4657] bg-[#0E141D] p-4 text-center text-[10px] leading-5 text-[#96A5B9]">
              Select a Text layer in the Timeline to browse and apply Essential Graphics presets.
            </div>
          )}
        </section>
      )}

      {section === 'record' && (
        <section className="space-y-3 rounded-lg border border-[#2B3542] bg-[#141A23] p-3">
          <div className="flex items-center gap-2"><Video className="h-4 w-4 text-[#60A5FA]" /><span className="text-[11px] font-semibold text-white">Screen & App Recorder</span></div>
          <p className="text-[9px] leading-4 text-[#8D9CAF]">Record a display, application window or browser tab. The recorded WebM is imported into the Project Bin and Timeline.</p>
          <div className="grid grid-cols-2 gap-2">
            <label className="flex items-center gap-2 rounded border border-[#2D3A4A] bg-[#0E141D] p-2 text-[9px] text-[#C6D2E0]">
              <input type="checkbox" checked={includeAudio} disabled={recording} onChange={(event) => setIncludeAudio(event.target.checked)} />
              System / Tab Audio
            </label>
            <label className="flex items-center gap-2 rounded border border-[#2D3A4A] bg-[#0E141D] p-2 text-[9px] text-[#C6D2E0]">
              <input type="checkbox" checked={includeMicrophone} disabled={recording} onChange={(event) => setIncludeMicrophone(event.target.checked)} />
              Microphone Mix
            </label>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="text-[9px] text-[#91A1B6]">Frame Rate
              <select value={recordFrameRate} disabled={recording} onChange={(event) => setRecordFrameRate(Number(event.target.value))}
                className="mt-1 w-full rounded border border-[#344255] bg-[#0C121A] px-2 py-1.5 text-[10px] text-white">
                <option value={24}>24 fps</option><option value={30}>30 fps</option><option value={60}>60 fps</option>
              </select>
            </label>
            <label className="text-[9px] text-[#91A1B6]">Encoding Quality
              <select value={recordQuality} disabled={recording} onChange={(event) => setRecordQuality(event.target.value as typeof recordQuality)}
                className="mt-1 w-full rounded border border-[#344255] bg-[#0C121A] px-2 py-1.5 text-[10px] text-white">
                <option value="draft">Draft · low bitrate</option><option value="standard">Standard · balanced</option><option value="high">High · larger files</option>
              </select>
            </label>
          </div>
          <div className="flex items-center justify-between gap-3 rounded-lg border border-[#36475C] bg-[#0D131B] p-3">
            <div><div className="font-mono text-lg font-semibold tabular-nums text-white">{Math.floor(recordTime / 60).toString().padStart(2, '0')}:{(recordTime % 60).toString().padStart(2, '0')}</div><div className="text-[9px] text-[#8494A8]">{recording ? (isPaused ? 'Recording paused' : 'Recording in progress') : 'Ready to capture'}</div></div>
            {recording ? (
              <div className="flex items-center gap-1.5">
                <button type="button" onClick={togglePauseRecording}
                  className="flex items-center gap-1 rounded-md border border-[#40536A] bg-[#172638] px-2.5 py-2 text-[9px] font-semibold text-[#CFE3FA] hover:bg-[#203A55]">
                  {isPaused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}{isPaused ? 'Resume' : 'Pause'}
                </button>
                <button type="button" onClick={stopRecording} className="flex items-center gap-1 rounded-md bg-[#9F303B] px-3 py-2 text-[10px] font-semibold text-white"><StopCircle className="h-3.5 w-3.5" /> Stop</button>
              </div>
            ) : <button type="button" onClick={() => void startRecording()} className="flex items-center gap-1.5 rounded-md bg-[#2563EB] px-3 py-2 text-[10px] font-semibold text-white hover:bg-[#1D4ED8]"><Circle className="h-3.5 w-3.5" /> Start Recording</button>}
          </div>
          {captureError && <p role="alert" className="rounded border border-[#74414A] bg-[#2A1B21] p-2 text-[9px] text-[#FCA5A5]">{captureError}</p>}
          <p className="text-[9px] leading-4 text-[#6F8095]">Display capture needs permission. Microphone and system audio are mixed into one recording track when the browser/runtime supplies them. High quality can use more CPU, RAM and disk space.</p>
        </section>
      )}

      {section === 'multicam' && (
        <section className="space-y-3 rounded-lg border border-[#2B3542] bg-[#141A23] p-3">
          <div className="flex items-center gap-2"><Camera className="h-4 w-4 text-[#60A5FA]" /><span className="text-[11px] font-semibold text-white">Multi-camera Assembly</span></div>
          <p className="text-[9px] leading-4 text-[#8D9CAF]">Choose 2–8 video assets to place as parallel Camera Angle tracks at the current playhead.</p>
          <div className="max-h-52 space-y-1 overflow-y-auto">
            {videoAssets.length === 0 ? <p className="py-4 text-center text-[10px] text-[#7E8CA0]">Import video files into the Project Bin first.</p> : videoAssets.map((asset) => (
              <div key={asset.id} className={`rounded border px-2 py-2 ${selectedCameraIds.includes(asset.id) ? 'border-[#476D9F] bg-[#14243A]' : 'border-[#2D3745] bg-[#0F151E]'}`}>
                <label className="flex items-center gap-2 text-[10px] text-[#CBD7E6]">
                  <input type="checkbox" checked={selectedCameraIds.includes(asset.id)} onChange={() => toggleCamera(asset.id)} disabled={!selectedCameraIds.includes(asset.id) && selectedCameraIds.length >= 8} />
                  <span className="min-w-0 flex-1 truncate">{asset.name}</span>
                  <span className="shrink-0 font-mono text-[9px] text-[#71839B]">{asset.duration.toFixed(1)}s</span>
                </label>
                {selectedCameraIds.includes(asset.id) && (
                  <label className="mt-2 flex items-center gap-2 text-[9px] text-[#91A1B6]">
                    <span className="shrink-0">Sync Offset (s)</span>
                    <input type="number" min={-30} max={30} step={0.01} value={cameraOffsets[asset.id] ?? 0}
                      onChange={(event) => setCameraOffsets((current) => ({ ...current, [asset.id]: Math.max(-30, Math.min(30, Number(event.target.value) || 0)) }))}
                      aria-label={`Sync offset for ${asset.name}`}
                      className="w-24 rounded border border-[#344255] bg-[#0B1119] px-2 py-1 text-right font-mono text-[10px] text-white" />
                    <span className="text-[8px] text-[#6C7D91]">relative to reference start</span>
                  </label>
                )}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <button type="button" className={buttonClass} onClick={() => void automaticallySyncCameras()}
              disabled={selectedCameraIds.length < 2 || audioSyncRunning}>
              {audioSyncRunning ? 'Analysing audio…' : 'Auto Waveform / Clap Sync'}
            </button>
            <button type="button" className={buttonClass} onClick={createMultiCamera} disabled={selectedCameraIds.length < 2}>
              Create Camera Stack
            </button>
          </div>
          {multicamMessage && <p role="status" className="text-[9px] leading-4 text-[#A7D7BE]">{multicamMessage}</p>}
          {cameraTracks.length > 0 && (
            <div className="space-y-1 border-t border-[#2B3542] pt-2">
              <div className="text-[9px] font-semibold uppercase tracking-wide text-[#7F92AA]">Camera Angle Switcher</div>
              <div className="text-[8px] text-[#71849C]">Keyboard cut: press 1–8 to switch camera angles while this tab is active</div>
              {cameraTracks.map((track, index) => (
                <button key={track.id} type="button" onClick={() => onActivateMultiCameraAngle(track.id)} aria-pressed={track.visible}
                  className={`flex w-full items-center justify-between rounded border px-2 py-1.5 text-left text-[10px] ${track.visible ? 'border-[#60A5FA] bg-[#1D344E] text-white' : 'border-[#303A49] bg-[#101720] text-[#A8B5C7]'}`}>
                  <span>Angle {index + 1} · {track.name.replace(/^Camera Angle \d+ · /, '')}</span><span>{track.visible ? 'Active' : 'Switch'}</span>
                </button>
              ))}
            </div>
          )}
          <p className="text-[9px] leading-4 text-[#6F8095]">Auto sync compares 50 ms FFmpeg audio-energy envelopes against the first selected camera. It works best when every camera records the same sharp clap or transient. Files over 16 MB or audio without a clear common event should use manual offsets.</p>
        </section>
      )}

      {section === 'immersive' && (
        <section className="space-y-3 rounded-lg border border-[#2B3542] bg-[#141A23] p-3">
          <div className="flex items-center gap-2"><Radio className="h-4 w-4 text-[#60A5FA]" /><span className="text-[11px] font-semibold text-white">Immersive Video Viewer</span></div>
          {activeClip ? <ImmersiveVideoViewer key={activeClip.id} src={activeClip.src!} title={activeClip.name} /> : <div className="rounded-lg border border-dashed border-[#3A4657] p-5 text-center text-[10px] leading-5 text-[#8C9CAF]">Select a video clip in the Timeline to preview it here in 360° mode.</div>}
          <p className="text-[9px] leading-4 text-[#6F8095]">For correct 360° display, the source should be an equirectangular panoramic video. Regular flat videos will appear distorted around the sphere.</p>
        </section>
      )}

      {section === 'plugins' && (
        <section className="space-y-3 rounded-lg border border-[#2B3542] bg-[#141A23] p-3">
          <div className="flex items-center gap-2"><Plug className="h-4 w-4 text-[#60A5FA]" /><span className="text-[11px] font-semibold text-white">Effect Extension Manager</span></div>
          <div className="rounded-md border border-[#344255] bg-[#0E141D] p-2.5">
            <div className="text-[9px] text-[#8294AA]">Kinetix Effect SDK</div><div className="mt-1 font-mono text-sm text-white">v{KINETIX_EFFECT_SDK_VERSION}</div>
            <div className="mt-1 text-[9px] text-[#9BAAC0]">{plugins.length} bundled extension suites registered</div>
          </div>
          {plugins.map((plugin) => (
            <div key={plugin.id} className="rounded-md border border-[#2D3A4A] bg-[#101720] p-2.5">
              <div className="flex items-center justify-between gap-2"><span className="text-[10px] font-semibold text-[#E3EBF6]">{plugin.name}</span><span className="text-[8px] text-[#8EA5C0]">v{plugin.version}</span></div>
              <p className="mt-1 text-[9px] leading-4 text-[#8D9CAF]">{plugin.description}</p>
              <p className="mt-1 font-mono text-[8px] text-[#60758F]">{plugin.id} · {plugin.author}</p>
            </div>
          ))}
          <div className="rounded-md border border-[#765A35] bg-[#261F16] p-2.5 space-y-2">
            <div className="text-[10px] font-semibold text-[#F6D7A6]">Native OpenFX discovery bridge · C++ worker</div>
            <p className="text-[9px] leading-4 text-[#C3A77D]">Scans selected folders for native OpenFX binaries and reads their exported plugin identifiers in a separate process. Only trusted folders should be scanned because loading a native module can execute its initializer with your user permissions.</p>
            <button type="button" className={buttonClass} onClick={() => void scanNativeOpenFxPlugins()} disabled={ofxScanning}>
              {ofxScanning ? 'Scanning native bundles…' : 'Scan OpenFX Plug-in Folder'}
            </button>
            <div className="rounded border border-[#5B462A] bg-[#1C1915] p-2">
              <div className="text-[9px] font-semibold text-[#F6D7A6]">Effect rendering host: not yet enabled</div>
              <p className="mt-1 text-[8px] leading-4 text-[#BCA27C]">This discovery worker deliberately does not call OfxPlugin::setHost or mainEntry. Full rendering still needs the OFX property, image-effect, clip, parameter, memory and message suites. Discovered plug-ins are not activated in the timeline.</p>
            </div>
            {ofxScanMessage && <p role="status" className="text-[9px] leading-4 text-[#E7C58F]">{ofxScanMessage}</p>}
            {ofxScanResult && (
              <div className="space-y-1.5">
                <div className="text-[8px] text-[#9AA9BD]">{ofxScanResult.candidateCount} candidate native file(s) inspected · scan-only mode</div>
                {ofxScanResult.plugins.map((plugin) => (
                  <div key={plugin.library + plugin.identifier} className="rounded border border-[#3C4B5E] bg-[#111923] p-2">
                    <div className="break-all text-[9px] font-semibold text-[#E6EEF9]">{plugin.identifier}</div>
                    <div className="mt-1 break-all font-mono text-[8px] text-[#8FA6C0]">{plugin.api} · API {plugin.apiVersion} · v{plugin.versionMajor}.{plugin.versionMinor}</div>
                    <div className="mt-1 break-all text-[8px] text-[#70839B]">{plugin.library}</div>
                  </div>
                ))}
                {ofxScanResult.errors.length > 0 && <p className="text-[8px] leading-4 text-[#D69A84]">{ofxScanResult.errors.length} candidate(s) could not be loaded; see plugin folder permissions/architecture.</p>}
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
};

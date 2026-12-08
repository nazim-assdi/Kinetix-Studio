import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDownToLine, ExternalLink, Image as ImageIcon, Music2, Box, Sun,
  Layers3, Film, Type, Search, RefreshCw, Loader2, ShieldCheck,
  BadgeCheck, Info, Download, Plus, ChevronDown, Globe2, Sparkles,
} from 'lucide-react';

type OnlineAsset = {
  id: string;
  provider: 'polyhaven' | 'ambientcg' | 'openverse';
  title: string;
  kind: string;
  description?: string;
  thumbnail?: string;
  sourceUrl: string;
  downloadUrl?: string;
  importUrl?: string;
  license: string;
  licenseUrl: string;
  attribution?: string;
  creator?: string;
  format?: string;
  tags?: string[];
  width?: number;
  height?: number;
  downloadCount?: number;
};

type AssetKind = 'all' | 'textures' | 'hdri' | 'models' | 'images' | 'audio' | 'video' | 'motion' | 'fonts';
type ProviderFilter = 'all' | 'polyhaven' | 'ambientcg' | 'openverse';

interface OnlineAssetLibraryProps {
  onImportFiles: (files: FileList) => void;
  onOpenProjectBin: () => void;
}

const CATEGORIES: Array<{ id: AssetKind; label: string; icon: React.ReactNode }> = [
  { id: 'all', label: 'All', icon: <Layers3 className="h-3.5 w-3.5" /> },
  { id: 'textures', label: 'PBR / Textures', icon: <ImageIcon className="h-3.5 w-3.5" /> },
  { id: 'hdri', label: 'HDRI', icon: <Sun className="h-3.5 w-3.5" /> },
  { id: 'models', label: '3D Models', icon: <Box className="h-3.5 w-3.5" /> },
  { id: 'images', label: 'Images / Icons', icon: <ImageIcon className="h-3.5 w-3.5" /> },
  { id: 'audio', label: 'SFX / Music', icon: <Music2 className="h-3.5 w-3.5" /> },
  { id: 'video', label: 'Stock Video', icon: <Film className="h-3.5 w-3.5" /> },
  { id: 'motion', label: 'Motion / Templates', icon: <Sparkles className="h-3.5 w-3.5" /> },
  { id: 'fonts', label: 'Fonts', icon: <Type className="h-3.5 w-3.5" /> },
];

const SOURCE_LINKS: Array<{
  name: string; provider: string; description: string; license: string;
  licenseUrl: string; url: string; categories: AssetKind[];
}> = [
  {
    name: 'Poly Haven', provider: 'CC0 Library',
    description: 'Photoreal 3D models, HDRI environments and PBR textures',
    license: 'CC0 · no attribution required',
    licenseUrl: 'https://polyhaven.com/license',
    url: 'https://polyhaven.com/',
    categories: ['all', 'textures', 'hdri', 'models'],
  },
  {
    name: 'ambientCG', provider: 'CC0 Library',
    description: 'PBR materials, HDRIs, decals, atlases, 3D models and images',
    license: 'CC0 · no attribution required',
    licenseUrl: 'https://docs.ambientcg.com/license/',
    url: 'https://ambientcg.com/',
    categories: ['all', 'textures', 'hdri', 'models', 'images'],
  },
  {
    name: 'Openverse', provider: 'Openly licensed',
    description: 'Search Creative Commons and public-domain images and audio',
    license: 'CC0 / PDM by default; BY licences optional',
    licenseUrl: 'https://docs.openverse.org/',
    url: 'https://openverse.org/',
    categories: ['all', 'images', 'audio'],
  },
  {
    name: 'Kenney', provider: 'CC0 Library',
    description: '2D sprites, UI packs, icons, models, textures and sounds',
    license: 'CC0 · no attribution required',
    licenseUrl: 'https://kenney.nl/support',
    url: 'https://kenney.nl/assets',
    categories: ['all', 'textures', 'models', 'images', 'audio', 'motion'],
  },
  {
    name: 'Mixkit · Stock Video', provider: 'Free License items only',
    description: 'Browse stock footage; check each item is marked Free License',
    license: 'Free License and Restricted License both exist',
    licenseUrl: 'https://mixkit.co/license/',
    url: 'https://mixkit.co/free-stock-video/',
    categories: ['all', 'video'],
  },
  {
    name: 'Mixkit · Sound Effects', provider: 'Free License items only',
    description: 'Download effects for video, film, games and social projects',
    license: 'Free License · do not redistribute the sound by itself',
    licenseUrl: 'https://mixkit.co/license/modal/sfxFree/',
    url: 'https://mixkit.co/free-sound-effects/',
    categories: ['all', 'audio'],
  },
  {
    name: 'Mixkit · Music', provider: 'Free License items only',
    description: 'Royalty-free music tracks; verify the item licence before use',
    license: 'Free License items only',
    licenseUrl: 'https://mixkit.co/license/',
    url: 'https://mixkit.co/free-stock-music/',
    categories: ['all', 'audio'],
  },
  {
    name: 'Mixkit · Templates', provider: 'Free License items only',
    description: 'After Effects, Premiere Pro, DaVinci Resolve and Final Cut templates',
    license: 'Free License items only',
    licenseUrl: 'https://mixkit.co/license/',
    url: 'https://mixkit.co/free-video-templates/',
    categories: ['all', 'motion'],
  },
  {
    name: 'Google Fonts', provider: 'Open Font Licences',
    description: 'Open-source font families; check the family licence (usually OFL)',
    license: 'Per-family licence · often SIL OFL',
    licenseUrl: 'https://developers.google.com/fonts/faq',
    url: 'https://fonts.google.com/',
    categories: ['all', 'fonts'],
  },
];

const kindIcon = (kind: string) => {
  const value = kind.toLowerCase();
  if (value.includes('audio') || value.includes('sound')) return <Music2 className="h-4 w-4" />;
  if (value.includes('model') || value.includes('3d')) return <Box className="h-4 w-4" />;
  if (value.includes('hdri') || value.includes('environment')) return <Sun className="h-4 w-4" />;
  if (value.includes('video')) return <Film className="h-4 w-4" />;
  return <ImageIcon className="h-4 w-4" />;
};

const formatBytes = (bytes?: number) => {
  if (!bytes || !Number.isFinite(bytes)) return '';
  if (bytes > 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  return Math.max(1, Math.round(bytes / 1024)) + ' KB';
};

export const OnlineAssetLibrary: React.FC<OnlineAssetLibraryProps> = ({ onImportFiles, onOpenProjectBin }) => {
  const [category, setCategory] = useState<AssetKind>('all');
  const [provider, setProvider] = useState<ProviderFilter>('all');
  const [search, setSearch] = useState('');
  const [submittedSearch, setSubmittedSearch] = useState('');
  const [includeAttribution, setIncludeAttribution] = useState(false);
  const [assets, setAssets] = useState<OnlineAsset[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [importingId, setImportingId] = useState<string | null>(null);
  const [transferProgress, setTransferProgress] = useState<{ title: string; loaded: number; total: number; complete: boolean } | null>(null);
  const [selected, setSelected] = useState<OnlineAsset | null>(null);

  const sourceCards = useMemo(() => SOURCE_LINKS.filter((item) => item.categories.includes(category)), [category]);

  const loadAssets = useCallback(async () => {
    setLoading(true);
    setError('');
    setNotice('');
    const tasks: Array<{ provider: ProviderFilter; kind: string }> = [];
    const add = (name: ProviderFilter, kind: string) => {
      if (provider === 'all' || provider === name) tasks.push({ provider: name, kind });
    };
    if (category === 'all' || category === 'textures') {
      add('polyhaven', 'textures');
      add('ambientcg', 'material');
    }
    if (category === 'all' || category === 'hdri') {
      add('polyhaven', 'hdris');
      add('ambientcg', 'hdri');
    }
    if (category === 'all' || category === 'models') {
      add('polyhaven', 'models');
      add('ambientcg', '3d-model');
    }
    if (category === 'all' || category === 'images') add('openverse', 'images');
    if (category === 'all' || category === 'audio') add('openverse', 'audio');

    if (!tasks.length) {
      setAssets([]);
      setLoading(false);
      return;
    }

    const responses = await Promise.allSettled(tasks.map(async (task) => {
      const params = new URLSearchParams({
        provider: task.provider,
        kind: task.kind,
        q: submittedSearch,
        limit: '30',
        includeAttribution: includeAttribution ? 'true' : 'false',
      });
      const response = await fetch('/api/online-assets?' + params.toString());
      const payload = await response.json() as { assets?: OnlineAsset[]; error?: string };
      if (!response.ok) throw new Error(payload.error || 'Asset source is unavailable.');
      return Array.isArray(payload.assets) ? payload.assets : [];
    }));

    const found: OnlineAsset[] = [];
    const errors: string[] = [];
    responses.forEach((result) => {
      if (result.status === 'fulfilled') found.push(...result.value);
      else errors.push(result.reason instanceof Error ? result.reason.message : 'A source could not be reached.');
    });
    const unique = new Map<string, OnlineAsset>();
    for (const asset of found) unique.set(asset.provider + ':' + asset.id, asset);
    setAssets(Array.from(unique.values()));
    if (found.length === 0 && errors.length) setError(errors[0]);
    else if (errors.length) setNotice('Some sources could not be reached. Available results are still shown.');
    setLoading(false);
  }, [category, provider, submittedSearch, includeAttribution]);

  useEffect(() => {
    void loadAssets();
  }, [loadAssets]);

  const importAsset = async (asset: OnlineAsset) => {
    const downloadUrl = asset.importUrl || asset.downloadUrl;
    if (!downloadUrl || importingId) return;
    setImportingId(asset.id);
    setError('');
    setNotice('');
    setTransferProgress({ title: asset.title, loaded: 0, total: 0, complete: false });
    try {
      const response = await fetch(downloadUrl);
      if (!response.ok) {
        const payload = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(payload.error || 'The source could not provide this asset file.');
      }
      const total = Number(response.headers.get('content-length') || 0);
      if (total > 80 * 1024 * 1024) throw new Error('This asset is larger than the 80 MB in-project download limit. Open the source page for the full package.');
      const chunks: ArrayBuffer[] = [];
      let loaded = 0;
      if (response.body) {
        const reader = response.body.getReader();
        try {
          while (true) {
            const result = await reader.read();
            if (result.done) break;
            if (!result.value) continue;
            loaded += result.value.byteLength;
            if (loaded > 80 * 1024 * 1024) {
              await reader.cancel();
              throw new Error('This asset is larger than the 80 MB in-project download limit. Open the source page for the full package.');
            }
            const safeChunk = new Uint8Array(result.value.byteLength);
            safeChunk.set(result.value);
            chunks.push(safeChunk.buffer);
            setTransferProgress({ title: asset.title, loaded, total, complete: false });
          }
        } finally {
          reader.releaseLock();
        }
      } else {
        const buffer = await response.arrayBuffer();
        loaded = buffer.byteLength;
        if (loaded > 80 * 1024 * 1024) throw new Error('This asset is larger than the 80 MB in-project download limit.');
        chunks.push(buffer);
      }
      if (!loaded) throw new Error('The provider returned an empty file.');
      const mime = response.headers.get('content-type') || 'application/octet-stream';
      const blob = new Blob(chunks, { type: mime });
      const disposition = response.headers.get('content-disposition') || '';
      const encodedName = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
      const plainName = disposition.match(/filename="?([^";]+)"?/i)?.[1];
      const safeFromHeader = (encodedName ? decodeURIComponent(encodedName) : plainName || '')
        .split(/[\\/]/).pop()?.replace(/[<>:"|?*\u0000-\u001f]/g, '-').trim();
      const fallbackExtension = asset.provider === 'ambientcg' ? 'zip'
        : asset.provider === 'polyhaven' ? asset.kind === 'models' ? 'glb' : asset.kind === 'hdris' ? 'hdr' : 'zip'
          : asset.kind === 'audio' ? 'mp3' : 'jpg';
      const formatExtension = /^[a-z0-9]{1,8}$/i.test(asset.format || '') ? asset.format!.toLowerCase() : fallbackExtension;
      const baseName = asset.title.replace(/[^a-z0-9_-]+/gi, '-').replace(/^-|-$/g, '').slice(0, 70) || 'online-asset';
      const fileName = safeFromHeader && safeFromHeader.includes('.') ? safeFromHeader : baseName + '.' + formatExtension;
      const file = new File([blob], fileName, { type: mime });
      Object.defineProperty(file, 'kinetixOnlineMetadata', {
        value: { sourceUrl: asset.sourceUrl, license: asset.license, attribution: asset.attribution, provider: asset.provider },
      });
      const transfer = new DataTransfer();
      transfer.items.add(file);
      onImportFiles(transfer.files);
      setTransferProgress({ title: asset.title, loaded, total: total || loaded, complete: true });
      setNotice('Downloaded "' + asset.title + '" and added it to the Project Bin.');
    } catch (cause) {
      setTransferProgress(null);
      setError(cause instanceof Error ? cause.message : 'Could not download this asset.');
    } finally {
      setImportingId(null);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden p-2">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#E6EDF7]">
            <Globe2 className="h-3.5 w-3.5 text-[#74B8FF]" /> Online Asset Library
          </div>
          <div className="mt-0.5 text-[9px] text-[#8693A5]">Browse previews · inspect licence · download to use in Kinetix</div>
        </div>
        <button type="button" onClick={() => void loadAssets()} disabled={loading}
          className="rounded border border-[#34445A] bg-[#1C2A3C] p-1.5 text-[#BFD9F7] hover:bg-[#263B55] disabled:opacity-40"
          title="Refresh online results" aria-label="Refresh online results">
          {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
        </button>
      </div>

      <div className="flex gap-1">
        <input value={search} onChange={(event) => setSearch(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter') setSubmittedSearch(search.trim()); }}
          placeholder="Search online assets..." aria-label="Search online assets"
          className="min-w-0 flex-1 rounded border border-[#303A49] bg-[#0D1219] px-2.5 py-2 text-[10px] text-[#E6EDF7] placeholder:text-[#657287] outline-none focus:border-[#4A79B7]" />
        <button type="button" onClick={() => setSubmittedSearch(search.trim())}
          className="flex items-center gap-1 rounded bg-[#315A92] px-2.5 text-[10px] font-semibold text-white hover:bg-[#3C6EAE]">
          <Search className="h-3 w-3" /> Search
        </button>
      </div>

      <div className="grid grid-cols-3 gap-1">
        {CATEGORIES.map((item) => (
          <button key={item.id} type="button" onClick={() => { setCategory(item.id); setSelected(null); }}
            className={'flex min-w-0 items-center gap-1 rounded border px-1.5 py-1.5 text-[9px] transition-colors ' +
              (category === item.id ? 'border-[#4773AA] bg-[#20334B] text-[#D8E9FF]' : 'border-[#293342] bg-[#171D26] text-[#92A0B2] hover:text-white')}>
            {item.icon}<span className="truncate">{item.label}</span>
          </button>
        ))}
      </div>

      <div className="flex items-center justify-between gap-1 rounded border border-[#293342] bg-[#111720] px-2 py-1.5">
        <label className="flex min-w-0 items-center gap-1.5 text-[9px] text-[#AAB6C6]">
          <input type="checkbox" checked={includeAttribution} onChange={(event) => setIncludeAttribution(event.target.checked)}
            className="accent-blue-500" />
          Include CC BY / BY-SA (credit required)
        </label>
        <span className="shrink-0 text-[8px] text-[#6E7D90]">{includeAttribution ? 'Commercial-use filter' : 'CC0 / Public Domain'}</span>
      </div>

      <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
        {([
          ['all', 'All sources'], ['polyhaven', 'Poly Haven'], ['ambientcg', 'ambientCG'], ['openverse', 'Openverse'],
        ] as Array<[ProviderFilter, string]>).map(([id, label]) => (
          <button key={id} type="button" onClick={() => setProvider(id)}
            className={'shrink-0 rounded px-2 py-1 text-[9px] ' +
              (provider === id ? 'bg-[#30445F] text-[#DDEBFA]' : 'bg-[#1A2029] text-[#8996A7] hover:text-white')}>
            {label}
          </button>
        ))}
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto pr-0.5">
        {loading && assets.length === 0 && (
          <div className="flex min-h-28 items-center justify-center gap-2 text-[10px] text-[#9BA9BB]">
            <Loader2 className="h-4 w-4 animate-spin" /> Connecting to free asset sources...
          </div>
        )}
        {error && <div role="alert" className="mb-2 rounded border border-[#78404A] bg-[#2A1B21] p-2 text-[9px] leading-relaxed text-[#FFB9C2]">{error}</div>}
        {notice && (
          <div role="status" className="mb-2 flex items-center justify-between gap-2 rounded border border-[#315B51] bg-[#152720] p-2 text-[9px] leading-relaxed text-[#A7E6CF]">
            <span className="min-w-0">{notice}</span>
            <button type="button" onClick={onOpenProjectBin} className="shrink-0 rounded bg-[#1F5547] px-2 py-1 font-semibold text-white hover:bg-[#286B59]">View in Project</button>
          </div>
        )}
        {transferProgress && (
          <div role="status" aria-live="polite" className="mb-2 rounded border border-[#314B69] bg-[#121F2D] px-2.5 py-2">
            <div className="flex items-center justify-between gap-2 text-[9px]">
              <span className="min-w-0 truncate font-medium text-[#DDEBFA]">{transferProgress.complete ? 'Added to Project' : 'Downloading'} · {transferProgress.title}</span>
              <span className="shrink-0 font-mono text-[#9CC8FA]">{transferProgress.total ? Math.min(100, Math.round(transferProgress.loaded / transferProgress.total * 100)) : transferProgress.complete ? 100 : '…'}%</span>
            </div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[#26374B]">
              <div className="h-full rounded-full bg-[#58A6F6] transition-[width]" style={{ width: (transferProgress.total ? Math.min(100, transferProgress.loaded / transferProgress.total * 100) : transferProgress.complete ? 100 : 8) + '%' }} />
            </div>
            <div className="mt-1 text-[8px] text-[#8299B3]">{(transferProgress.loaded / (1024 * 1024)).toFixed(1)} MB{transferProgress.total ? ' / ' + (transferProgress.total / (1024 * 1024)).toFixed(1) + ' MB' : ''}</div>
          </div>
        )}

        {selected && (
          <section className="mb-2 rounded-lg border border-[#3A526F] bg-[#172333] p-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[10px] font-semibold text-white">{selected.title}</div>
                <div className="mt-0.5 text-[8px] text-[#A9BCD3]">{selected.provider} · {selected.kind} · {selected.license}</div>
              </div>
              <button type="button" onClick={() => setSelected(null)} className="rounded p-1 text-[#91A2B7] hover:bg-[#293A4E] hover:text-white" aria-label="Close asset details">×</button>
            </div>
            {selected.description && <p className="mt-2 text-[9px] leading-relaxed text-[#AEBBCB]">{selected.description}</p>}
            {selected.creator && <div className="mt-1 text-[9px] text-[#A6B5C8]">Creator: {selected.creator}</div>}
            {selected.attribution && <div className="mt-1 rounded bg-[#2B2A1D] p-1.5 text-[8px] leading-relaxed text-[#E8D8A7]">{selected.attribution}</div>}
            <div className="mt-2 flex items-center gap-1.5">
              <a href={selected.licenseUrl} target="_blank" rel="noreferrer"
                className="flex items-center gap-1 rounded border border-[#44566C] px-2 py-1.5 text-[9px] text-[#D5E1EE] hover:bg-[#243449]">
                <ShieldCheck className="h-3 w-3" /> Licence
              </a>
              <a href={selected.sourceUrl} target="_blank" rel="noreferrer"
                className="flex flex-1 items-center justify-center gap-1 rounded border border-[#44566C] px-2 py-1.5 text-[9px] text-[#D5E1EE] hover:bg-[#243449]">
                <ExternalLink className="h-3 w-3" /> Source page
              </a>
              {(selected.importUrl || selected.downloadUrl) && (
                <button type="button" onClick={() => void importAsset(selected)} disabled={Boolean(importingId)}
                  className="flex items-center gap-1 rounded bg-[#315A92] px-2 py-1.5 text-[9px] font-semibold text-white hover:bg-[#3C6EAE] disabled:opacity-45">
                  {importingId === selected.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Download className="h-3 w-3" />}
                  Download to Project
                </button>
              )}
            </div>
          </section>
        )}

        <div className="mb-1 flex items-center justify-between text-[9px] text-[#7F8DA0]">
          <span>{assets.length} live results</span>
          <span>Previews open asset details</span>
        </div>

        {assets.length > 0 && (
          <div className="grid grid-cols-2 gap-1.5">
            {assets.map((asset) => (
              <button key={asset.provider + ':' + asset.id} type="button" onClick={() => setSelected(asset)}
                className={'group overflow-hidden rounded-lg border text-left transition-colors ' +
                  (selected?.id === asset.id ? 'border-[#5485BE] bg-[#1C2B3D]' : 'border-[#2B3544] bg-[#171D26] hover:border-[#48617E]')}>
                <div className="relative flex aspect-[4/3] items-center justify-center overflow-hidden bg-[#0B1017]">
                  {asset.thumbnail ? (
                    <img src={asset.thumbnail} alt={asset.title} loading="lazy" className="h-full w-full object-cover transition-transform group-hover:scale-[1.03]" />
                  ) : (
                    <div className="flex flex-col items-center gap-1 text-[#6F8199]">{kindIcon(asset.kind)}<span className="text-[8px] uppercase">{asset.kind}</span></div>
                  )}
                  <span className="absolute left-1 top-1 rounded bg-black/75 px-1.5 py-0.5 text-[7px] font-semibold text-white">{asset.provider === 'ambientcg' ? 'ambientCG' : asset.provider === 'polyhaven' ? 'POLY HAVEN' : 'OPENVERSE'}</span>
                  <span className="absolute bottom-1 right-1 rounded bg-black/75 px-1.5 py-0.5 text-[7px] text-[#DDE6F0]">{asset.license}</span>
                </div>
                <div className="space-y-1 p-1.5">
                  <div className="line-clamp-2 min-h-7 text-[9px] font-semibold leading-snug text-[#DCE5F0]">{asset.title}</div>
                  <div className="flex items-center justify-between gap-1 text-[8px] text-[#8291A4]">
                    <span className="truncate">{asset.kind}</span>
                    {asset.format && <span className="shrink-0 uppercase">{asset.format}</span>}
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}

        {!loading && assets.length === 0 && !error && (
          <div className="rounded-lg border border-dashed border-[#354254] bg-[#111720] p-3 text-center text-[9px] leading-relaxed text-[#8997A9]">
            No live items for this category yet. Use the source cards below to browse the provider's full catalogue.
          </div>
        )}

        <div className="mt-3 border-t border-[#2A3442] pt-2">
          <div className="mb-1.5 flex items-center gap-1 text-[9px] font-semibold uppercase tracking-wide text-[#A6B4C5]">
            <Globe2 className="h-3 w-3" /> More free libraries
          </div>
          <div className="space-y-1.5">
            {sourceCards.map((source) => (
              <article key={source.name} className="rounded border border-[#2A3544] bg-[#151C25] p-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[9px] font-semibold text-[#D7E2F0]">{source.name}</div>
                    <p className="mt-0.5 text-[8px] leading-relaxed text-[#8796A9]">{source.description}</p>
                    <div className="mt-1 flex items-center gap-1 text-[8px] text-[#A7D9C6]"><BadgeCheck className="h-3 w-3" /> {source.license}</div>
                  </div>
                  <a href={source.url} target="_blank" rel="noreferrer" aria-label={'Open ' + source.name}
                    className="shrink-0 rounded border border-[#3A4B61] bg-[#202B3A] p-1.5 text-[#BDD4F0] hover:bg-[#2A3B51]"><ExternalLink className="h-3.5 w-3.5" /></a>
                </div>
                <a href={source.licenseUrl} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 text-[8px] text-[#8DB7E6] hover:text-white">
                  <Info className="h-2.5 w-2.5" /> Read licence
                </a>
              </article>
            ))}
          </div>
        </div>
      </div>

      <div className="shrink-0 rounded border border-[#293747] bg-[#111923] px-2 py-1.5 text-[8px] leading-relaxed text-[#8292A6]">
        <strong className="text-[#B9CBE0]">Licence check:</strong> CC0/PDM is selected by default. CC BY/SA needs creator credit; Mixkit has separate Free and Restricted item licences. Always keep the source and licence record with downloaded files.
        <div className="mt-0.5 text-[#6D8DAD]">Powered by Poly Haven · ambientCG · Openverse</div>
      </div>
    </div>
  );
};

import React, { useRef, useState } from 'react';
import { Archive, CheckCircle2, FolderOpen, HardDrive, Loader2, XCircle } from 'lucide-react';

type DirectoryHandleLike = FileSystemDirectoryHandle & {
  values(): AsyncIterable<FileSystemHandle>;
  resolve?(possibleChild: FileSystemHandle): Promise<string[] | null>;
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<DirectoryHandleLike>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FileSystemFileHandle>;
};

interface DirectoryPickerWindow extends Window {
  showDirectoryPicker?: (options?: { mode?: 'read' | 'readwrite' }) => Promise<DirectoryHandleLike>;
}
interface BackupFile { path: string; handle: FileSystemFileHandle; size: number; }

interface MediaBackupPanelProps {
  projectName: string;
  createProjectBackup: () => Promise<Blob>;
}

async function collectFiles(directory: DirectoryHandleLike, prefix = ''): Promise<BackupFile[]> {
  const files: BackupFile[] = [];
  for await (const entry of directory.values()) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.kind === 'file') {
      const fileHandle = entry as FileSystemFileHandle;
      const file = await fileHandle.getFile();
      files.push({ path, handle: fileHandle, size: file.size });
    } else if (entry.kind === 'directory') {
      files.push(...await collectFiles(entry as DirectoryHandleLike, path));
    }
  }
  return files;
}

async function ensureDirectory(root: DirectoryHandleLike, parts: string[]): Promise<DirectoryHandleLike> {
  let current = root;
  for (const part of parts) current = await current.getDirectoryHandle(part, { create: true });
  return current;
}

export const MediaBackupPanel: React.FC<MediaBackupPanelProps> = ({ projectName, createProjectBackup }) => {
  const [source, setSource] = useState<DirectoryHandleLike | null>(null);
  const [destination, setDestination] = useState<DirectoryHandleLike | null>(null);
  const [files, setFiles] = useState<BackupFile[]>([]);
  const [includeProject, setIncludeProject] = useState(true);
  const [copying, setCopying] = useState(false);
  const [progress, setProgress] = useState({ count: 0, total: 0, bytes: 0, totalBytes: 0 });
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cancelRequestedRef = useRef(false);

  const supportsDirectoryPicker = typeof (window as DirectoryPickerWindow).showDirectoryPicker === 'function';
  const pickDirectory = async (mode: 'read' | 'readwrite') => {
    const picker = (window as DirectoryPickerWindow).showDirectoryPicker;
    if (!picker) {
      setError('Folder access requires a Chromium-based desktop browser with the File System Access API.');
      return null;
    }
    try {
      return await picker({ mode });
    } catch (cause) {
      if (cause instanceof Error && cause.name === 'AbortError') return null;
      throw cause;
    }
  };

  const chooseSource = async () => {
    setError(null); setStatus(null);
    try {
      const handle = await pickDirectory('read');
      if (!handle) return;
      setSource(handle);
      setFiles([]);
      setStatus('Scanning source folder…');
      const listed = await collectFiles(handle);
      setFiles(listed);
      setStatus(`Source scanned · ${listed.length.toLocaleString()} files`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not read the source folder.');
      setStatus(null);
    }
  };

  const chooseDestination = async () => {
    setError(null);
    try {
      const handle = await pickDirectory('readwrite');
      if (!handle) return;
      setDestination(handle);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not open the backup destination.');
    }
  };

  const clone = async () => {
    if (!source || !destination || copying) return;
    setError(null); setStatus(null); cancelRequestedRef.current = false; setCopying(true);
    let completed = 0, completedBytes = 0;
    const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
    setProgress({ count: 0, total: files.length, bytes: 0, totalBytes });
    try {
      if (await source.isSameEntry(destination)) throw new Error('Source and destination are the same folder. Choose another drive or folder.');
      const sourceContainsDestination = await source.resolve?.(destination);
      const destinationContainsSource = await destination.resolve?.(source);
      if (sourceContainsDestination || destinationContainsSource) throw new Error('Choose a backup destination outside the source folder tree to prevent recursive or self-copy operations.');
      const root = await destination.getDirectoryHandle(source.name, { create: true });
      for (const item of files) {
        if (cancelRequestedRef.current) break;
        const segments = item.path.split('/');
        const filename = segments.pop();
        if (!filename) continue;
        const parent = await ensureDirectory(root, segments);
        const sourceFile = await item.handle.getFile();
        const targetFile = await parent.getFileHandle(filename, { create: true });
        const writable = await targetFile.createWritable();
        try {
          await writable.write(sourceFile);
          await writable.close();
        } catch (cause) {
          await writable.abort().catch(() => undefined);
          throw cause;
        }
        completed++;
        completedBytes += sourceFile.size;
        setProgress({ count: completed, total: files.length, bytes: completedBytes, totalBytes });
      }
      if (cancelRequestedRef.current) {
        setStatus(`Copy cancelled · ${completed} of ${files.length} files copied`);
        return;
      }
      let snapshotWritten = false;
      if (includeProject) {
        const blob = await createProjectBackup();
        const filename = `${projectName.replace(/[^a-zA-Z0-9._-]/g, '_') || 'Kinetix-Project'}.kinetix.json`;
        const handle = await destination.getFileHandle(filename, { create: true });
        const writable = await handle.createWritable();
        await writable.write(blob);
        await writable.close();
        snapshotWritten = true;
      }
      const manifest = {
        application: 'Kinetix Studio',
        createdAt: new Date().toISOString(),
        sourceFolder: source.name,
        fileCount: completed,
        totalBytes: completedBytes,
        projectSnapshot: snapshotWritten,
      };
      const manifestHandle = await destination.getFileHandle('kinetix-backup-manifest.json', { create: true });
      const manifestWriter = await manifestHandle.createWritable();
      await manifestWriter.write(new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json' }));
      await manifestWriter.close();
      setStatus(`Backup complete · ${completed} files · ${snapshotWritten ? 'project snapshot included' : 'media only'}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The media backup could not be completed.');
    } finally {
      setCopying(false);
    }
  };

  const formatBytes = (bytes: number) => bytes < 1024 * 1024
    ? `${(bytes / 1024).toFixed(1)} KB`
    : bytes < 1024 * 1024 * 1024
      ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
      : `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;

  return <div className="space-y-3 p-2" data-testid="media-backup-panel">
    <div className="flex items-center gap-2"><HardDrive className="h-4 w-4 text-[#60A5FA]" /><div><div className="text-xs font-semibold text-[#E8EDF5]">Media Drive Cloning & Backup</div><div className="text-[9px] text-[#8290A2]">Copy a folder tree to another drive</div></div></div>
    {!supportsDirectoryPicker && <div role="alert" className="rounded border border-[#6B4C2C] bg-[#2C2116] p-2 text-[10px] text-[#FCD7A4]">This browser does not expose secure folder access. Use the Windows desktop build or a Chromium browser over HTTPS/localhost.</div>}
    <div className="space-y-2 rounded border border-[#2B3748] bg-[#121821] p-2.5">
      <div className="flex items-center gap-2">
        <FolderOpen className="h-4 w-4 shrink-0 text-[#8DBBFA]" />
        <div className="min-w-0 flex-1"><div className="text-[9px] uppercase tracking-wider text-[#8594A9]">Source Drive / Folder</div><div className="truncate text-[11px] text-white">{source?.name ?? 'Not selected'}</div></div>
        <button type="button" disabled={copying || !supportsDirectoryPicker} onClick={() => void chooseSource()} className="rounded bg-[#273A52] px-2 py-1.5 text-[10px] font-semibold text-[#D5E8FF] hover:bg-[#345477] disabled:opacity-40">Browse</button>
      </div>
      <div className="h-px bg-[#2A3544]" />
      <div className="flex items-center gap-2">
        <HardDrive className="h-4 w-4 shrink-0 text-[#34D399]" />
        <div className="min-w-0 flex-1"><div className="text-[9px] uppercase tracking-wider text-[#8594A9]">Backup Destination</div><div className="truncate text-[11px] text-white">{destination?.name ?? 'Not selected'}</div></div>
        <button type="button" disabled={copying || !supportsDirectoryPicker} onClick={() => void chooseDestination()} className="rounded bg-[#1D473D] px-2 py-1.5 text-[10px] font-semibold text-[#A7F3D0] hover:bg-[#27604F] disabled:opacity-40">Browse</button>
      </div>
    </div>
    <div className="rounded border border-[#2B3748] bg-[#121821] p-2.5 space-y-2">
      <div className="flex items-center justify-between text-[10px]"><span className="text-[#AAB8C9]">Source contents</span><span className="font-mono text-[#93C5FD]">{files.length.toLocaleString()} files · {formatBytes(files.reduce((sum, item) => sum + item.size, 0))}</span></div>
      <label className="flex items-center gap-2 text-[10px] text-[#D1DBE8]"><input type="checkbox" checked={includeProject} disabled={copying} onChange={(event) => setIncludeProject(event.target.checked)} className="accent-[#60A5FA]" />Include portable .kinetix.json project snapshot</label>
      <div className="text-[9px] leading-4 text-[#7F8FA2]">The source folder is copied into a same-named folder at the destination. Existing files with matching names are overwritten. Choose a separate drive or folder for the destination.</div>
    </div>
    {copying && <div className="space-y-1 rounded border border-[#2B3748] bg-[#101722] p-2.5">
      <div className="flex items-center justify-between text-[10px]"><span className="flex items-center gap-1.5 text-[#C8D9EE]"><Loader2 className="h-3 w-3 animate-spin" />Copying media…</span><span className="font-mono text-[#93C5FD]">{progress.count}/{progress.total}</span></div>
      <div className="h-1.5 overflow-hidden rounded-full bg-[#283548]"><div className="h-full bg-[#3B82F6] transition-all" style={{ width: `${progress.total ? progress.count / progress.total * 100 : 0}%` }} /></div>
      <div className="text-[9px] text-[#8291A4]">{formatBytes(progress.bytes)} / {formatBytes(progress.totalBytes)}</div>
      <button type="button" onClick={() => { cancelRequestedRef.current = true; }} className="flex items-center gap-1 text-[10px] text-[#FCA5A5] hover:text-white"><XCircle className="h-3 w-3" />Cancel after current file</button>
    </div>}
    {!copying && <button type="button" disabled={!source || !destination || files.length === 0 || !supportsDirectoryPicker} onClick={() => void clone()} className="flex w-full items-center justify-center gap-2 rounded bg-[#2563EB] px-3 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:opacity-40"><Archive className="h-3.5 w-3.5" />Clone Media & Create Backup</button>}
    {status && <div role="status" className="flex items-start gap-1.5 rounded border border-[#235948] bg-[#14261F] p-2 text-[10px] text-[#9AE6C5]"><CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0" />{status}</div>}
    {error && <div role="alert" className="flex items-start gap-1.5 rounded border border-[#6D303A] bg-[#2A181D] p-2 text-[10px] text-[#FCA5A5]"><XCircle className="mt-0.5 h-3 w-3 shrink-0" />{error}</div>}
  </div>;
};

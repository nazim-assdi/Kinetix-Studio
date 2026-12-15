import type { SavedProjectPayload } from '../types/editor';
import { isProjectRecoveryPointDue, sortProjectRecoveryPoints, type ProjectRecoveryPoint, type ProjectRecoveryReason } from './projectRecovery';

const DB_NAME = 'kinetix-studio-storage';
const STORE_NAME = 'projects';
const AUTOSAVE_KEY = 'latest';
const LIBRARY_INDEX_KEY = 'library:index';
const LIBRARY_PREFIX = 'library:project:';
const RECOVERY_INDEX_PREFIX = 'recovery:index:';
const RECOVERY_PROJECT_PREFIX = 'recovery:project:';

const recoveryIndexKey = (projectId: string) => `${RECOVERY_INDEX_PREFIX}${projectId}`;
const recoveryProjectKey = (projectId: string, recoveryId: string) => `${RECOVERY_PROJECT_PREFIX}${projectId}:${recoveryId}`;

export interface ProjectLibraryEntry {
  id: string;
  name: string;
  folder: string;
  savedAt: string;
  clipCount: number;
  compositionName: string;
}

function openProjectDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not available in this browser.'));
      return;
    }
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not open project storage.'));
    request.onblocked = () => reject(new Error('Project storage is blocked by another browser tab.'));
  });
}

async function readLibraryIndex(store: IDBObjectStore): Promise<ProjectLibraryEntry[]> {
  return new Promise((resolve, reject) => {
    const request = store.get(LIBRARY_INDEX_KEY);
    request.onsuccess = () => {
      const value = request.result;
      resolve(Array.isArray(value) ? value as ProjectLibraryEntry[] : []);
    };
    request.onerror = () => reject(request.error ?? new Error('Could not load the project library index.'));
  });
}

/** Ask the browser to retain the editor's IndexedDB project store between sessions. */
export async function requestPersistentProjectStorage(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.storage?.persist) return false;
  try {
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

export async function saveProjectToIndexedDb(payload: SavedProjectPayload): Promise<void> {
  const db = await openProjectDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readwrite');
      transaction.objectStore(STORE_NAME).put(payload, AUTOSAVE_KEY);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('Could not save project media.'));
      transaction.onabort = () => reject(transaction.error ?? new Error('Project save was aborted.'));
    });
  } finally {
    db.close();
  }
}

export async function loadProjectFromIndexedDb(): Promise<SavedProjectPayload | null> {
  const db = await openProjectDatabase();
  try {
    return await new Promise<SavedProjectPayload | null>((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readonly');
      const request = transaction.objectStore(STORE_NAME).get(AUTOSAVE_KEY);
      request.onsuccess = () => resolve((request.result as SavedProjectPayload | undefined) ?? null);
      request.onerror = () => reject(request.error ?? new Error('Could not load saved project.'));
    });
  } finally {
    db.close();
  }
}

export async function listSavedProjects(): Promise<ProjectLibraryEntry[]> {
  const db = await openProjectDatabase();
  try {
    return await new Promise<ProjectLibraryEntry[]>((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readonly');
      void readLibraryIndex(transaction.objectStore(STORE_NAME)).then(resolve, reject);
      transaction.onerror = () => reject(transaction.error ?? new Error('Could not read project library.'));
    });
  } finally {
    db.close();
  }
}

export async function saveNamedProject(
  payload: SavedProjectPayload,
  entry: Omit<ProjectLibraryEntry, 'savedAt' | 'clipCount' | 'compositionName'> & { savedAt?: string }
): Promise<ProjectLibraryEntry> {
  const db = await openProjectDatabase();
  const savedAt = entry.savedAt ?? new Date().toISOString();
  const record: ProjectLibraryEntry = {
    ...entry,
    savedAt,
    clipCount: payload.clips.length,
    compositionName: payload.composition.name,
  };
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readwrite');
      const store = transaction.objectStore(STORE_NAME);
      const indexRequest = store.get(LIBRARY_INDEX_KEY);
      indexRequest.onsuccess = () => {
        const previous = Array.isArray(indexRequest.result) ? indexRequest.result as ProjectLibraryEntry[] : [];
        store.put(payload, `${LIBRARY_PREFIX}${record.id}`);
        store.put([record, ...previous.filter((item) => item.id !== record.id)], LIBRARY_INDEX_KEY);
      };
      indexRequest.onerror = () => transaction.abort();
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('Could not save project to the library.'));
      transaction.onabort = () => reject(transaction.error ?? new Error('Project library save was aborted.'));
    });
    return record;
  } finally {
    db.close();
  }
}

export async function loadNamedProject(id: string): Promise<SavedProjectPayload | null> {
  const db = await openProjectDatabase();
  try {
    return await new Promise<SavedProjectPayload | null>((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readonly');
      const request = transaction.objectStore(STORE_NAME).get(`${LIBRARY_PREFIX}${id}`);
      request.onsuccess = () => resolve((request.result as SavedProjectPayload | undefined) ?? null);
      request.onerror = () => reject(request.error ?? new Error('Could not open the selected project.'));
    });
  } finally {
    db.close();
  }
}


export async function saveProjectRecoveryPoint(
  payload: SavedProjectPayload,
  details: { projectId: string; projectName: string; reason: ProjectRecoveryReason },
  options: { minIntervalMs?: number } = {}
): Promise<ProjectRecoveryPoint | null> {
  const projectId = details.projectId.trim();
  if (!projectId || projectId.length > 180) throw new Error('A valid project ID is required for a recovery point.');
  const db = await openProjectDatabase();
  try {
    return await new Promise<ProjectRecoveryPoint | null>((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readwrite');
      const store = transaction.objectStore(STORE_NAME);
      const request = store.get(recoveryIndexKey(projectId));
      let result: ProjectRecoveryPoint | null = null;
      request.onsuccess = () => {
        const existing = Array.isArray(request.result) ? request.result as ProjectRecoveryPoint[] : [];
        const now = Date.now();
        if (options.minIntervalMs && !isProjectRecoveryPointDue(existing[0]?.savedAt, now, options.minIntervalMs)) return;
        const id = `recovery_${now.toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
        const entry: ProjectRecoveryPoint = {
          id,
          projectId,
          projectName: details.projectName.trim().slice(0, 180) || 'Untitled Project',
          savedAt: new Date(now).toISOString(),
          reason: details.reason,
          clipCount: payload.clips.length,
          assetCount: payload.assets?.length ?? 0,
        };
        const next = sortProjectRecoveryPoints([entry, ...existing]);
        const retainedIds = new Set(next.map((point) => point.id));
        for (const point of existing) {
          if (!retainedIds.has(point.id)) store.delete(recoveryProjectKey(projectId, point.id));
        }
        store.put(payload, recoveryProjectKey(projectId, id));
        store.put(next, recoveryIndexKey(projectId));
        result = entry;
      };
      request.onerror = () => transaction.abort();
      transaction.oncomplete = () => resolve(result);
      transaction.onerror = () => reject(transaction.error ?? new Error('Could not save the project recovery point.'));
      transaction.onabort = () => reject(transaction.error ?? new Error('Project recovery save was aborted.'));
    });
  } finally {
    db.close();
  }
}

export async function listProjectRecoveryPoints(projectId: string): Promise<ProjectRecoveryPoint[]> {
  const db = await openProjectDatabase();
  try {
    return await new Promise<ProjectRecoveryPoint[]>((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readonly');
      const request = transaction.objectStore(STORE_NAME).get(recoveryIndexKey(projectId));
      request.onsuccess = () => resolve(sortProjectRecoveryPoints(Array.isArray(request.result) ? request.result as ProjectRecoveryPoint[] : []));
      request.onerror = () => reject(request.error ?? new Error('Could not read project recovery history.'));
      transaction.onerror = () => reject(transaction.error ?? new Error('Could not read project recovery history.'));
    });
  } finally {
    db.close();
  }
}

export async function loadProjectRecoveryPoint(projectId: string, recoveryId: string): Promise<SavedProjectPayload | null> {
  const db = await openProjectDatabase();
  try {
    return await new Promise<SavedProjectPayload | null>((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readonly');
      const request = transaction.objectStore(STORE_NAME).get(recoveryProjectKey(projectId, recoveryId));
      request.onsuccess = () => {
        const value = request.result as SavedProjectPayload | undefined;
        resolve(value && value.composition && Array.isArray(value.tracks) && Array.isArray(value.clips) ? value : null);
      };
      request.onerror = () => reject(request.error ?? new Error('Could not load this recovery point.'));
      transaction.onerror = () => reject(transaction.error ?? new Error('Could not load this recovery point.'));
    });
  } finally {
    db.close();
  }
}

export async function deleteProjectRecoveryPoint(projectId: string, recoveryId: string): Promise<void> {
  const db = await openProjectDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readwrite');
      const store = transaction.objectStore(STORE_NAME);
      const request = store.get(recoveryIndexKey(projectId));
      request.onsuccess = () => {
        const existing = Array.isArray(request.result) ? request.result as ProjectRecoveryPoint[] : [];
        store.delete(recoveryProjectKey(projectId, recoveryId));
        store.put(existing.filter((point) => point.id !== recoveryId), recoveryIndexKey(projectId));
      };
      request.onerror = () => transaction.abort();
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('Could not delete the recovery point.'));
      transaction.onabort = () => reject(transaction.error ?? new Error('Recovery point deletion was aborted.'));
    });
  } finally {
    db.close();
  }
}

export async function deleteNamedProject(id: string): Promise<void> {
  const db = await openProjectDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readwrite');
      const store = transaction.objectStore(STORE_NAME);
      const request = store.get(LIBRARY_INDEX_KEY);
      request.onsuccess = () => {
        const previous = Array.isArray(request.result) ? request.result as ProjectLibraryEntry[] : [];
        store.delete(`${LIBRARY_PREFIX}${id}`);
        store.put(previous.filter((item) => item.id !== id), LIBRARY_INDEX_KEY);
      };
      request.onerror = () => transaction.abort();
      const recoveryRequest = store.get(recoveryIndexKey(id));
      recoveryRequest.onsuccess = () => {
        const recoveryPoints = Array.isArray(recoveryRequest.result) ? recoveryRequest.result as ProjectRecoveryPoint[] : [];
        for (const point of recoveryPoints) store.delete(recoveryProjectKey(id, point.id));
        store.delete(recoveryIndexKey(id));
      };
      recoveryRequest.onerror = () => transaction.abort();
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('Could not delete project.'));
      transaction.onabort = () => reject(transaction.error ?? new Error('Project deletion was aborted.'));
    });
  } finally {
    db.close();
  }
}

import type { MatteFrame } from './personSegmentation';

export interface PersonMatteSequenceRef {
  id: string;
  model: string;
  modelVersion: string;
  fps: number;
  frameCount: number;
  durationSeconds: number;
  sourceStartSeconds: number;
  sourceRate: number;
  sourceWidth: number;
  sourceHeight: number;
  matteWidth: number;
  matteHeight: number;
  createdAt: string;
  /** Incremented whenever a user paints or erases a matte frame. */
  revision?: number;
}

interface StoredMatteFrame extends MatteFrame {
  sequenceId: string;
}

const DB_NAME = 'kinetix-person-mattes';
const DB_VERSION = 1;
const SEQUENCES = 'sequences';
const FRAMES = 'frames';
let databasePromise: Promise<IDBDatabase> | null = null;

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') return Promise.reject(new Error('IndexedDB is not available in this environment.'));
  if (databasePromise) return databasePromise;
  databasePromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(SEQUENCES)) db.createObjectStore(SEQUENCES, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(FRAMES)) {
        const store = db.createObjectStore(FRAMES, { keyPath: ['sequenceId', 'frameIndex'] });
        store.createIndex('by-sequence', 'sequenceId', { unique: false });
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); databasePromise = null; };
      resolve(db);
    };
    request.onerror = () => { databasePromise = null; reject(request.error ?? new Error('Could not open the person matte database.')); };
    request.onblocked = () => { databasePromise = null; reject(new Error('The person matte database is blocked by another Kinetix window.')); };
  });
  return databasePromise;
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Person matte database request failed.'));
  });
}

export async function savePersonMatteSequence(ref: PersonMatteSequenceRef): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(SEQUENCES, 'readwrite');
  tx.objectStore(SEQUENCES).put(ref);
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Could not save person matte sequence metadata.'));
    tx.onabort = () => reject(tx.error ?? new Error('Person matte metadata save was cancelled.'));
  });
}

export async function writePersonMatteFrame(sequenceId: string, frame: MatteFrame): Promise<void> {
  if (!sequenceId || !Number.isInteger(frame.frameIndex) || frame.frameIndex < 0 ||
      frame.width < 1 || frame.height < 1 || frame.alpha.length !== frame.width * frame.height) {
    throw new Error('The person matte frame is invalid.');
  }
  const db = await openDatabase();
  const tx = db.transaction(FRAMES, 'readwrite', { durability: 'relaxed' });
  const record: StoredMatteFrame = { ...frame, sequenceId, alpha: new Uint8Array(frame.alpha) };
  tx.objectStore(FRAMES).put(record);
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Could not persist a person matte frame.'));
    tx.onabort = () => reject(tx.error ?? new Error('Person matte frame write was cancelled.'));
  });
}

export async function getPersonMatteSequence(sequenceId: string): Promise<PersonMatteSequenceRef | null> {
  const db = await openDatabase();
  const value = await requestResult<PersonMatteSequenceRef | undefined>(
    db.transaction(SEQUENCES, 'readonly').objectStore(SEQUENCES).get(sequenceId)
  );
  return value ?? null;
}

export async function getPersonMatteFrame(sequenceId: string, frameIndex: number): Promise<MatteFrame | null> {
  const db = await openDatabase();
  const value = await requestResult<StoredMatteFrame | undefined>(
    db.transaction(FRAMES, 'readonly').objectStore(FRAMES).get([sequenceId, frameIndex])
  );
  if (!value) return null;
  return {
    frameIndex: value.frameIndex,
    timestampMs: value.timestampMs,
    width: value.width,
    height: value.height,
    alpha: new Uint8Array(value.alpha),
  };
}

export async function deletePersonMatteSequence(sequenceId: string): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction([SEQUENCES, FRAMES], 'readwrite');
  tx.objectStore(SEQUENCES).delete(sequenceId);
  const range = IDBKeyRange.only(sequenceId);
  const cursor = tx.objectStore(FRAMES).index('by-sequence').openKeyCursor(range);
  cursor.onsuccess = () => {
    const current = cursor.result;
    if (current) {
      tx.objectStore(FRAMES).delete(current.primaryKey);
      current.continue();
    }
  };
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Could not delete person matte sequence.'));
    tx.onabort = () => reject(tx.error ?? new Error('Person matte deletion was cancelled.'));
  });
}

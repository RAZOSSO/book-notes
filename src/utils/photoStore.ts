import { createId } from "./id";

/**
 * Photos are kept in IndexedDB, not localStorage: localStorage holds only a
 * few MB per site, which a handful of phone photos would fill. Memos and
 * cards store just the photo ids.
 */

const DB_NAME = "book-notes-photos";
const STORE = "photos";
const PHOTO_ID_PREFIX = "photo-";
const MAX_SIDE = 1600;
const JPEG_QUALITY = 0.8;

let dbPromise: Promise<IDBDatabase> | null = null;

/** Photos added in this session, so cleanup never races a photo that is about to be referenced. */
const recentlyAdded = new Map<string, number>();
const RECENT_MS = 10 * 60 * 1000;

function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore(STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        dbPromise = null;
        reject(req.error ?? new Error("写真の保存場所を開けませんでした"));
      };
    });
  }
  return dbPromise;
}

function run<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const req = fn(tx.objectStore(STORE));
        tx.oncomplete = () => resolve(req ? req.result : (undefined as T));
        tx.onerror = () => reject(tx.error ?? new Error("写真の保存に失敗しました"));
        tx.onabort = () => reject(tx.error ?? new Error("写真の保存に失敗しました（容量不足の可能性があります）"));
      }),
  );
}

/** Shrink a picked image to at most MAX_SIDE px and re-encode as JPEG. */
async function compressImage(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const width = Math.round(img.naturalWidth * scale);
    const height = Math.round(img.naturalHeight * scale);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.drawImage(img, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", JPEG_QUALITY));
    return blob ?? file;
  } catch {
    throw new Error("この画像は読み込めませんでした。別の写真を選んでください。");
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Compress and store picked photos. Returns their new ids in order. */
export async function addPhotos(files: FileList | File[]): Promise<string[]> {
  const ids: string[] = [];
  for (const file of Array.from(files)) {
    if (!file.type.startsWith("image/") && file.type !== "") continue;
    const blob = await compressImage(file);
    const id = PHOTO_ID_PREFIX + createId();
    recentlyAdded.set(id, Date.now());
    await run("readwrite", (store) => store.put(blob, id));
    ids.push(id);
  }
  return ids;
}

export function getPhoto(id: string): Promise<Blob | undefined> {
  return run<Blob | undefined>("readonly", (store) => store.get(id));
}

export async function deletePhotos(ids: string[] | undefined): Promise<void> {
  if (!ids?.length) return;
  await run("readwrite", (store) => {
    for (const id of ids) store.delete(id);
  });
}

async function allPhotoIds(): Promise<string[]> {
  const keys = await run<IDBValidKey[]>("readonly", (store) => store.getAllKeys());
  return keys.map(String);
}

// ---- backup ----

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  return (await fetch(dataUrl)).blob();
}

/** The given stored photos as data URLs, keyed by id (missing ones are skipped). */
export async function exportPhotos(ids: string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const id of new Set(ids)) {
    const blob = await getPhoto(id);
    if (blob) out[id] = await blobToDataUrl(blob);
  }
  return out;
}

/** Replace every stored photo with the given ones (used when restoring a backup). */
export async function replaceAllPhotos(photos: Record<string, string>): Promise<void> {
  const entries = await Promise.all(
    Object.entries(photos).map(async ([id, url]) => [id, await dataUrlToBlob(url)] as const),
  );
  const now = Date.now();
  for (const [id] of entries) recentlyAdded.set(id, now);
  await run("readwrite", (store) => {
    store.clear();
    for (const [id, blob] of entries) store.put(blob, id);
  });
}

/**
 * Delete photos nothing refers to any more: not saved data, and not an
 * unsaved draft (drafts keep photo ids in localStorage under book-notes:draft:).
 */
export async function removeUnusedPhotos(referenced: Iterable<string>): Promise<void> {
  const keep = new Set(referenced);
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith("book-notes:draft:")) continue;
      const raw = localStorage.getItem(key) ?? "";
      for (const m of raw.matchAll(/photo-[0-9a-zA-Z-]+/g)) keep.add(m[0]);
    }
  } catch {
    return; // if drafts can't be read, don't risk deleting anything
  }
  const now = Date.now();
  for (const [id, at] of recentlyAdded) {
    if (now - at < RECENT_MS) keep.add(id);
    else recentlyAdded.delete(id);
  }
  const unused = (await allPhotoIds()).filter((id) => !keep.has(id));
  await deletePhotos(unused);
}

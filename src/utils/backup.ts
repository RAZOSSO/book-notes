import type { LibraryData } from "../types";
import { normalizeData, referencedPhotoIds } from "../store/LibraryContext";
import { exportPhotos } from "./photoStore";

const APP_ID = "book-notes";
// v2 adds `photos` (data URLs keyed by photo id). v1 backups have no photos.
const BACKUP_VERSION = 2;
const LAST_BACKUP_KEY = "book-notes:last-backup-at";

interface BackupFile {
  app: typeof APP_ID;
  version: number;
  exportedAt: string;
  data: LibraryData;
  photos?: Record<string, string>;
}

export interface ParsedBackup {
  data: LibraryData;
  photos: Record<string, string>;
}

/** Build the backup file, photos included. */
export async function createBackupFile(data: LibraryData): Promise<File> {
  const backup: BackupFile = {
    app: APP_ID,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    data,
    photos: await exportPhotos(referencedPhotoIds(data)),
  };
  return new File([JSON.stringify(backup)], backupFilename(), { type: "application/json" });
}

function backupFilename(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `読書ノート-バックアップ-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.json`;
}

/** Parse a backup file's text. Throws an Error with a user-facing message. */
export function parseBackup(text: string): ParsedBackup {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.trim());
  } catch {
    throw new Error("バックアップファイルとして読み込めませんでした。保存したファイルをそのまま選んでください。");
  }
  if (
    !parsed ||
    typeof parsed !== "object" ||
    (parsed as Partial<BackupFile>).app !== APP_ID ||
    typeof (parsed as Partial<BackupFile>).data !== "object"
  ) {
    throw new Error("読書ノートのバックアップファイルではないようです。");
  }
  const backup = parsed as BackupFile;
  const data = normalizeData(backup.data);
  if (!Array.isArray(data.books)) {
    throw new Error("バックアップの中身が壊れているようです。");
  }
  const photos: Record<string, string> = {};
  for (const [id, url] of Object.entries(backup.photos ?? {})) {
    if (typeof url === "string" && url.startsWith("data:image/")) photos[id] = url;
  }
  return { data, photos };
}

export function getLastBackupAt(): string | null {
  try {
    return localStorage.getItem(LAST_BACKUP_KEY);
  } catch {
    return null;
  }
}

export function markBackedUp(): string {
  const now = new Date().toISOString();
  try {
    localStorage.setItem(LAST_BACKUP_KEY, now);
  } catch {
    // best-effort
  }
  return now;
}

/** Thrown when the share sheet needs a fresh tap (iPhone, after a slow build). */
export class NeedsTapError extends Error {}

/**
 * Hand the backup to the user. On phones this opens the share sheet
 * (iPhone: "ファイルに保存"); elsewhere it downloads the file.
 * Returns false if the user cancelled the share sheet.
 */
export async function saveBackupFile(file: File): Promise<boolean> {
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: file.name });
      return true;
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return false;
      // Safari only opens the share sheet right after a tap; building the
      // file (reading photos) can take too long, so ask for another tap.
      if (err instanceof DOMException && err.name === "NotAllowedError") throw new NeedsTapError();
      // otherwise fall through to a plain download
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

import {
  BACKUP_FILENAME,
  exportDatabaseToBackup,
  importBackupToDatabase,
  validateBackupFile,
} from './fileSync';
import type { LastRepBackupFile } from '../types/models';

const GOOGLE_CLIENT_ID_STORAGE = 'lastrep_google_client_id';
const LEGACY_GOOGLE_CLIENT_ID_STORAGE = 'fitboy_google_client_id';
const DRIVE_META_STORAGE = 'lastrep_drive_sync_meta';
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client';

export interface DriveSyncMeta {
  fileId?: string;
  lastSyncedAt?: string;
  lastRemoteModifiedTime?: string;
}

interface GoogleTokenResponse {
  access_token?: string;
  error?: string;
  error_description?: string;
}

interface GoogleTokenClient {
  requestAccessToken: (options?: { prompt?: string }) => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (config: {
            client_id: string;
            scope: string;
            callback: (response: GoogleTokenResponse) => void;
          }) => GoogleTokenClient;
        };
      };
    };
  }
}

let cachedAccessToken: string | null = null;
let gisLoadPromise: Promise<void> | null = null;

export function getEffectiveGoogleClientId(): string {
  const envId = (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)?.trim();
  if (envId) return envId;
  if (typeof localStorage === 'undefined') return '';
  return (
    localStorage.getItem(GOOGLE_CLIENT_ID_STORAGE) ??
    localStorage.getItem(LEGACY_GOOGLE_CLIENT_ID_STORAGE) ??
    ''
  );
}

export function setStoredGoogleClientId(clientId: string): void {
  if (typeof localStorage === 'undefined') return;
  const trimmed = clientId.trim();
  if (!trimmed) {
    localStorage.removeItem(GOOGLE_CLIENT_ID_STORAGE);
  } else {
    localStorage.setItem(GOOGLE_CLIENT_ID_STORAGE, trimmed);
  }
}

export function getDriveSyncMeta(): DriveSyncMeta {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(DRIVE_META_STORAGE);
    return raw ? (JSON.parse(raw) as DriveSyncMeta) : {};
  } catch {
    return {};
  }
}

function setDriveSyncMeta(meta: DriveSyncMeta): void {
  if (typeof localStorage === 'undefined') return;
  localStorage.setItem(DRIVE_META_STORAGE, JSON.stringify(meta));
}

export function clearDriveConnection(): void {
  cachedAccessToken = null;
  if (typeof localStorage !== 'undefined') {
    localStorage.removeItem(DRIVE_META_STORAGE);
  }
}

export function isDriveSessionConnected(): boolean {
  return Boolean(cachedAccessToken);
}

function loadGisScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Google Drive sync requires a browser.'));
  }
  if (window.google?.accounts?.oauth2) {
    return Promise.resolve();
  }
  if (gisLoadPromise) return gisLoadPromise;

  gisLoadPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = GIS_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      gisLoadPromise = null;
      reject(new Error('Failed to load Google Identity Services (check internet connection).'));
    };
    document.head.appendChild(script);
  });
  return gisLoadPromise;
}

export async function authorizeGoogleDrive(interactive = true): Promise<string> {
  if (cachedAccessToken) return cachedAccessToken;

  const clientId = getEffectiveGoogleClientId();
  if (!clientId) {
    throw new Error(
      'Missing Google OAuth Client ID. Add one in Settings or set VITE_GOOGLE_CLIENT_ID.',
    );
  }

  await loadGisScript();
  const oauth2 = window.google?.accounts?.oauth2;
  if (!oauth2) {
    throw new Error('Google Identity Services did not initialize.');
  }

  return new Promise((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: clientId,
      scope: DRIVE_SCOPE,
      callback: (response) => {
        if (response.error || !response.access_token) {
          reject(
            new Error(
              response.error_description ||
                response.error ||
                'Google authorization was canceled.',
            ),
          );
          return;
        }
        cachedAccessToken = response.access_token;
        resolve(response.access_token);
      },
    });
    client.requestAccessToken({ prompt: interactive ? '' : 'none' });
  });
}

async function findDriveBackupFile(
  token: string,
): Promise<{ id: string; modifiedTime: string } | null> {
  const query = encodeURIComponent(
    `name='${BACKUP_FILENAME}' and trashed=false`,
  );
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${query}&fields=files(id,name,modifiedTime)&orderBy=modifiedTime desc&pageSize=1`,
    {
      headers: { Authorization: `Bearer ${token}` },
    },
  );
  if (!res.ok) {
    if (res.status === 401) cachedAccessToken = null;
    throw new Error(`Drive search failed (${res.status}).`);
  }
  const json = (await res.json()) as {
    files?: Array<{ id: string; modifiedTime: string }>;
  };
  return json.files?.[0] ?? null;
}

async function downloadDriveBackupFile(
  token: string,
  fileId: string,
): Promise<LastRepBackupFile> {
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
    {
      headers: { Authorization: `Bearer ${token}` },
    },
  );
  if (!res.ok) {
    if (res.status === 401) cachedAccessToken = null;
    throw new Error(`Drive download failed (${res.status}).`);
  }
  const raw = await res.json();
  return validateBackupFile(raw);
}

async function uploadDriveBackupFile(
  token: string,
  backup: LastRepBackupFile,
  existingFileId?: string,
): Promise<{ id: string; modifiedTime: string }> {
  const metadata = {
    name: BACKUP_FILENAME,
    mimeType: 'application/json',
  };
  const boundary = 'lastrep_sync_boundary_7f9a';
  const body = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    JSON.stringify(metadata),
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    JSON.stringify(backup),
    `--${boundary}--`,
  ].join('\r\n');

  const url = existingFileId
    ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(existingFileId)}?uploadType=multipart&fields=id,modifiedTime`
    : `https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,modifiedTime`;

  const res = await fetch(url, {
    method: existingFileId ? 'PATCH' : 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body,
  });

  if (!res.ok) {
    if (res.status === 401) cachedAccessToken = null;
    throw new Error(`Drive upload failed (${res.status}).`);
  }
  return (await res.json()) as { id: string; modifiedTime: string };
}

export interface DriveSyncOutcome {
  action: 'pushed_new' | 'merged_and_pushed';
  syncedAt: string;
  fileId: string;
  summary: string;
}

/**
 * Simple single-file two-way sync:
 * 1. If lastrep-data.json exists in Google Drive, downloads & merges newer records into IndexedDB.
 * 2. Exports the merged state and uploads it back to lastrep-data.json.
 */
export async function syncWithGoogleDrive(): Promise<DriveSyncOutcome> {
  const token = await authorizeGoogleDrive(true);
  const existing = await findDriveBackupFile(token);

  if (existing) {
    const remoteBackup = await downloadDriveBackupFile(token, existing.id);
    await importBackupToDatabase(remoteBackup, 'merge');
    const mergedBackup = await exportDatabaseToBackup();
    const updated = await uploadDriveBackupFile(token, mergedBackup, existing.id);
    const now = new Date().toISOString();
    setDriveSyncMeta({
      fileId: updated.id,
      lastSyncedAt: now,
      lastRemoteModifiedTime: updated.modifiedTime,
    });
    return {
      action: 'merged_and_pushed',
      syncedAt: now,
      fileId: updated.id,
      summary: `Merged with Drive and saved ${mergedBackup.data.workouts.length} workouts & ${mergedBackup.data.machines.length} machines.`,
    };
  }

  const localBackup = await exportDatabaseToBackup();
  const created = await uploadDriveBackupFile(token, localBackup);
  const now = new Date().toISOString();
  setDriveSyncMeta({
    fileId: created.id,
    lastSyncedAt: now,
    lastRemoteModifiedTime: created.modifiedTime,
  });
  return {
    action: 'pushed_new',
    syncedAt: now,
    fileId: created.id,
    summary: `Created ${BACKUP_FILENAME} in your Google Drive (${localBackup.data.workouts.length} workouts, ${localBackup.data.machines.length} machines).`,
  };
}

/**
 * Non-blocking best-effort Drive sync called after finishing a workout when
 * autoSyncDrive is enabled and a token is already active in this session.
 */
export async function trySilentDriveSync(): Promise<boolean> {
  if (!cachedAccessToken) return false;
  try {
    await syncWithGoogleDrive();
    return true;
  } catch {
    return false;
  }
}

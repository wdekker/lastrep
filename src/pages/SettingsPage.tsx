import { useRef, useState } from 'react';
import {
  Bug,
  Check,
  Cloud,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  MapPin,
  Moon,
  RefreshCw,
  ShieldCheck,
  Sun,
  Trash2,
  Upload,
} from 'lucide-react';
import { db } from '../db/database';
import { ensureInitialData, resetSeedCache } from '../db/seed';
import { ConfirmDialog } from '../components/ConfirmDialog';
import {
  clearDiagnosticLogs,
  formatDiagnosticReport,
  getDiagnosticLogs,
} from '../services/diagnostics';
import {
  JOINT_AREA_LABELS,
  SPLIT_CONFIGS,
  type Gym,
  type JointArea,
  type SplitType,
  type ThemePreference,
  type UserProfile,
  type WeightUnit,
} from '../types/models';
import {
  getStoredGeminiApiKey,
  isGeminiApiKeyVerified,
  setStoredGeminiApiKey,
  validateGeminiApiKey,
} from '../services/geminiVision';
import { trackEvent } from '../services/analytics';
import {
  exportDatabaseToBackup,
  exportWorkoutsToCsv,
  importBackupToDatabase,
  triggerCsvDownload,
  triggerJsonDownload,
} from '../services/fileSync';
import {
  clearDriveConnection,
  getDriveSyncMeta,
  getEffectiveGoogleClientId,
  setStoredGoogleClientId,
  syncWithGoogleDrive,
} from '../services/googleDriveSync';
import { getCurrentPosition } from '../services/location';

interface SettingsPageProps {
  profile: UserProfile;
  gym: Gym | undefined;
  onUpdateProfile: (patch: Partial<UserProfile>) => Promise<void>;
  onUpdateGym: (gymId: string, patch: Partial<Gym>) => Promise<void>;
}

const JOINT_OPTIONS: JointArea[] = [
  'elbow',
  'shoulder',
  'knee',
  'lower_back',
  'wrist',
  'hip',
  'neck',
];

export function SettingsPage({
  profile,
  gym,
  onUpdateProfile,
  onUpdateGym,
}: SettingsPageProps) {
  const [name, setName] = useState(profile.displayName);
  const [gymName, setGymName] = useState(gym?.name ?? 'SportCity');
  const [geminiKey, setGeminiKey] = useState(getStoredGeminiApiKey());
  const [showKey, setShowKey] = useState(false);
  const [keySavedMsg, setKeySavedMsg] = useState('');
  const [keyError, setKeyError] = useState('');
  const [validatingKey, setValidatingKey] = useState(false);
  const [keyVerified, setKeyVerified] = useState(() => isGeminiApiKeyVerified());

  const [googleClientId, setGoogleClientId] = useState(
    getEffectiveGoogleClientId(),
  );
  const [driveMeta, setDriveMeta] = useState(getDriveSyncMeta());
  const [syncingDrive, setSyncingDrive] = useState(false);
  const [syncMsg, setSyncMsg] = useState('');
  const [syncErr, setSyncErr] = useState('');

  const [importMode, setImportMode] = useState<'merge' | 'replace'>('merge');
  const [locMsg, setLocMsg] = useState('');
  const [savingLoc, setSavingLoc] = useState(false);
  const [diagLogs, setDiagLogs] = useState(() => getDiagnosticLogs());
  const [diagCopiedMsg, setDiagCopiedMsg] = useState('');
  const [showResetConfirm, setShowResetConfirm] = useState(false);

  const importRef = useRef<HTMLInputElement>(null);

  const toggleJoint = async (j: JointArea) => {
    const next = profile.jointSensitivities.includes(j)
      ? profile.jointSensitivities.filter((x) => x !== j)
      : [...profile.jointSensitivities, j];
    await onUpdateProfile({ jointSensitivities: next });
  };

  const handleSaveGeminiKey = async () => {
    setKeySavedMsg('');
    setKeyError('');
    const trimmed = geminiKey.trim();

    if (!trimmed) {
      setStoredGeminiApiKey('');
      setKeyVerified(false);
      setKeySavedMsg('API key cleared.');
      return;
    }

    setValidatingKey(true);
    try {
      const result = await validateGeminiApiKey(trimmed);
      if (!result.ok) {
        setKeyVerified(false);
        setKeyError(result.error);
        return;
      }
      setStoredGeminiApiKey(trimmed, true);
      setKeyVerified(true);
      setKeySavedMsg('API key verified and saved locally!');
    } finally {
      setValidatingKey(false);
    }
  };

  const handleExportJson = async () => {
    const backup = await exportDatabaseToBackup();
    triggerJsonDownload(backup);
    setSyncMsg(
      `Exported lastrep-data.json (${backup.data.workouts.length} workouts, ${backup.data.machines.length} machines).`,
    );
    setSyncErr('');
  };

  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSyncMsg('');
    setSyncErr('');
    try {
      const text = await file.text();
      const raw = JSON.parse(text);
      const res = await importBackupToDatabase(raw, importMode);
      setSyncMsg(
        `${res.mode === 'merge' ? 'Merged' : 'Restored'} ${res.workoutsCount} workouts, ${res.machinesCount} machines, and ${res.checkInsCount} check-ins.`,
      );
    } catch (err) {
      setSyncErr(
        err instanceof Error ? err.message : 'Could not import backup file.',
      );
    } finally {
      e.target.value = '';
    }
  };

  const handleDriveSync = async () => {
    setSyncMsg('');
    setSyncErr('');
    setStoredGoogleClientId(googleClientId);
    setSyncingDrive(true);
    try {
      const outcome = await syncWithGoogleDrive();
      setDriveMeta(getDriveSyncMeta());
      setSyncMsg(outcome.summary);
      trackEvent('drive-sync');
    } catch (err) {
      setSyncErr(
        err instanceof Error ? err.message : 'Google Drive sync failed.',
      );
    } finally {
      setSyncingDrive(false);
    }
  };

  const handleSaveGymLocation = async () => {
    if (!gym) return;
    setSavingLoc(true);
    setLocMsg('');
    try {
      const coords = await getCurrentPosition();
      await onUpdateGym(gym.id, { lat: coords.lat, lng: coords.lng });
      setLocMsg(
        `Saved GPS for ${gym.name} (${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)}).`,
      );
    } catch (err) {
      setLocMsg(
        err instanceof Error ? err.message : 'Could not capture GPS location.',
      );
    } finally {
      setSavingLoc(false);
    }
  };

  return (
    <div className="space-y-4 px-4 pb-28 pt-safe">
      <header className="pt-3">
        <h1 className="text-xl font-bold text-fg">Settings</h1>
        <p className="text-xs text-muted">
          Training profile, AI key, and your personal file sync
        </p>
      </header>

      {/* Profile & Gym */}
      <section className="space-y-3 rounded-3xl border border-border bg-surface p-4">
        <h2 className="text-sm font-bold text-fg">Profile & Home Gym</h2>

        <div className="grid grid-cols-2 gap-2.5">
          <label className="block">
            <span className="mb-1 block text-xs text-muted">Name</span>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onBlur={() =>
                onUpdateProfile({ displayName: name.trim() || 'Athlete' })
              }
              className="w-full rounded-xl border border-border bg-surface-2 px-3 py-2 text-sm text-fg focus:border-accent focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs text-muted">Gym Name</span>
            <input
              type="text"
              value={gymName}
              onChange={(e) => setGymName(e.target.value)}
              onBlur={() =>
                gym &&
                onUpdateGym(gym.id, { name: gymName.trim() || 'SportCity' })
              }
              className="w-full rounded-xl border border-border bg-surface-2 px-3 py-2 text-sm text-fg focus:border-accent focus:outline-none"
            />
          </label>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <div>
            <span className="mb-1 block text-xs text-muted">Unit</span>
            <div className="grid grid-cols-2 gap-1 rounded-xl border border-border bg-surface-2 p-1">
              {(['kg', 'lb'] as WeightUnit[]).map((u) => (
                <button
                  key={u}
                  type="button"
                  onClick={() => onUpdateProfile({ unit: u })}
                  className={`rounded-lg py-1.5 text-xs font-bold uppercase ${
                    profile.unit === u
                      ? 'bg-accent text-accent-fg'
                      : 'text-muted'
                  }`}
                >
                  {u}
                </button>
              ))}
            </div>
          </div>

          <div>
            <span className="mb-1 block text-xs text-muted">Goal / Wk</span>
            <select
              value={profile.weeklyGoal}
              onChange={(e) =>
                onUpdateProfile({ weeklyGoal: Number(e.target.value) })
              }
              className="w-full rounded-xl border border-border bg-surface-2 px-2 py-2 text-xs font-bold text-fg"
            >
              {[2, 3, 4, 5, 6].map((n) => (
                <option key={n} value={n}>
                  {n}× / week
                </option>
              ))}
            </select>
          </div>

          <div>
            <span className="mb-1 block text-xs text-muted">Rest Timer</span>
            <select
              value={profile.defaultRestSeconds}
              onChange={(e) =>
                onUpdateProfile({ defaultRestSeconds: Number(e.target.value) })
              }
              className="w-full rounded-xl border border-border bg-surface-2 px-2 py-2 text-xs font-bold text-fg"
            >
              {[60, 75, 90, 120, 150].map((s) => (
                <option key={s} value={s}>
                  {s}s
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Workout Split */}
        <div>
          <span className="mb-1 block text-xs text-muted">Workout Split</span>
          <div className="grid grid-cols-3 gap-1.5 rounded-xl border border-border bg-surface-2 p-1">
            {(Object.keys(SPLIT_CONFIGS) as SplitType[]).map((s) => {
              const active = (profile.splitType ?? 'upper_lower') === s;
              return (
                <button
                  key={s}
                  type="button"
                  onClick={() =>
                    onUpdateProfile({
                      splitType: s,
                      nextWorkoutDay: SPLIT_CONFIGS[s].days[0].id,
                    })
                  }
                  className={`rounded-lg px-2 py-2 text-[11px] font-bold leading-tight transition-colors ${
                    active ? 'bg-accent text-accent-fg' : 'text-muted hover:text-fg'
                  }`}
                >
                  {SPLIT_CONFIGS[s].label}
                </button>
              );
            })}
          </div>
          <p className="mt-1 text-[11px] text-muted">
            {SPLIT_CONFIGS[profile.splitType ?? 'upper_lower'].description}
          </p>
        </div>

        {/* Save Gym GPS */}
        <label className="flex cursor-pointer items-center justify-between gap-2 rounded-2xl border border-border bg-surface-2/60 p-3">
          <div className="text-xs">
            <div className="font-semibold text-fg">
              Rest Complete Sound Chime
            </div>
            <div className="text-muted">
              Plays a soft tone when rest ends (helpful on iPhone)
            </div>
          </div>
          <input
            type="checkbox"
            checked={Boolean(profile.restChimeEnabled)}
            onChange={(e) =>
              onUpdateProfile({ restChimeEnabled: e.target.checked })
            }
            className="h-5 w-5 accent-accent"
          />
        </label>

        {gym && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border bg-surface-2/60 p-3">
            <div className="text-xs">
              <div className="font-semibold text-fg">
                Near-Gym Check-In Location
              </div>
              <div className="text-muted">
                {gym.lat && gym.lng
                  ? `Saved (${gym.lat.toFixed(3)}, ${gym.lng.toFixed(3)})`
                  : 'Tap while at your gym to bookmark GPS'}
              </div>
            </div>
            <button
              type="button"
              onClick={handleSaveGymLocation}
              disabled={savingLoc}
              className="flex items-center gap-1.5 rounded-xl bg-accent/15 px-3 py-2 text-xs font-bold text-accent"
            >
              <MapPin className="h-3.5 w-3.5" />
              {savingLoc ? 'Locating…' : 'Save Here'}
            </button>
          </div>
        )}
        {locMsg && <p className="text-xs text-muted">{locMsg}</p>}

        {/* Joint Sensitivities */}
        <div>
          <span className="mb-1.5 block text-xs text-muted">
            Joint Sensitivities (Coach extra care)
          </span>
          <div className="flex flex-wrap gap-1.5">
            {JOINT_OPTIONS.map((j) => {
              const active = profile.jointSensitivities.includes(j);
              return (
                <button
                  key={j}
                  type="button"
                  onClick={() => toggleJoint(j)}
                  className={`flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium ${
                    active
                      ? 'border-warn bg-warn/15 text-warn'
                      : 'border-border bg-surface-2 text-muted'
                  }`}
                >
                  {active && <Check className="h-3 w-3" />}
                  {JOINT_AREA_LABELS[j]}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Theme */}
      <section className="space-y-2.5 rounded-3xl border border-border bg-surface p-4">
        <h2 className="text-sm font-bold text-fg">Appearance</h2>
        <div className="grid grid-cols-3 gap-1.5 rounded-2xl border border-border bg-surface-2 p-1">
          {(
            [
              { id: 'dark', label: 'Dark Gym', icon: Moon },
              { id: 'light', label: 'Light', icon: Sun },
              { id: 'system', label: 'System', icon: RefreshCw },
            ] as Array<{
              id: ThemePreference;
              label: string;
              icon: typeof Moon;
            }>
          ).map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => onUpdateProfile({ theme: t.id })}
                className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-bold ${
                  profile.theme === t.id
                    ? 'bg-accent text-accent-fg'
                    : 'text-muted hover:text-fg'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>
      </section>

      {/* AI Machine Recognition (BYOK Gemini) */}
      <section className="space-y-2.5 rounded-3xl border border-border bg-surface p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-accent" />
            <h2 className="text-sm font-bold text-fg">
              AI Machine Photo Recognition (BYOK)
            </h2>
          </div>
          {keyVerified ? (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-success/40 bg-success/15 px-2 py-0.5 text-[10px] font-bold text-success">
              <Check className="h-3 w-3" />
              Verified
            </span>
          ) : getStoredGeminiApiKey() ? (
            <span className="shrink-0 rounded-full border border-accent/40 bg-accent/15 px-2 py-0.5 text-[10px] font-bold text-accent">
              Saved
            </span>
          ) : (
            <span className="shrink-0 rounded-full border border-warn/40 bg-warn/15 px-2 py-0.5 text-[10px] font-bold text-warn">
              Required for camera
            </span>
          )}
        </div>
        <p className="text-xs text-muted">
          Paste your own free Google AI Studio{' '}
          <strong>Gemini API key</strong> to automatically identify gym machines
          from photos right from your phone. Stored locally on this device only
          (never exported in backups).
        </p>

        <div className="space-y-2 rounded-2xl border border-border bg-surface-2/60 p-3 text-xs text-muted">
          <div className="font-semibold text-fg">
            How to get a free key (takes ~30 seconds):
          </div>
          <ol className="list-decimal space-y-1 pl-4">
            <li>
              Open{' '}
              <a
                href="https://aistudio.google.com/apikey"
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-accent underline underline-offset-2"
              >
                Google AI Studio (API Keys)
              </a>{' '}
              and sign in with your Google account.
            </li>
            <li>
              Click <strong className="text-fg">Create API key</strong> (create
              or pick a project if prompted).
            </li>
            <li>Copy the key and paste it below.</li>
          </ol>
          <a
            href="https://aistudio.google.com/apikey"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-xl border border-accent/40 bg-accent/15 px-3 py-1.5 text-xs font-bold text-accent hover:bg-accent/20"
          >
            Open Google AI Studio
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>

        <div className="flex gap-2">
          <div className="relative flex-1">
            <input
              type={showKey ? 'text' : 'password'}
              value={geminiKey}
              onChange={(e) => setGeminiKey(e.target.value)}
              placeholder="AIza…"
              className="w-full rounded-xl border border-border bg-surface-2 py-2.5 pl-3 pr-10 text-xs font-mono text-fg focus:border-accent focus:outline-none"
            />
            <button
              type="button"
              onClick={() => setShowKey((v) => !v)}
              aria-label="Toggle API key visibility"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted"
            >
              {showKey ? (
                <EyeOff className="h-4 w-4" />
              ) : (
                <Eye className="h-4 w-4" />
              )}
            </button>
          </div>
          <button
            type="button"
            onClick={handleSaveGeminiKey}
            disabled={validatingKey}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-bold text-accent-fg disabled:opacity-60"
          >
            {validatingKey ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Validating…
              </>
            ) : !geminiKey.trim() && getStoredGeminiApiKey() ? (
              'Clear'
            ) : (
              'Verify & Save'
            )}
          </button>
        </div>
        {keySavedMsg && <p className="text-xs text-success">{keySavedMsg}</p>}
        {keyError && (
          <p className="rounded-xl bg-danger/15 px-3 py-2 text-xs text-danger">
            {keyError}
          </p>
        )}
      </section>

      {/* Simple File Sync & Google Drive */}
      <section className="space-y-3 rounded-3xl border border-border bg-surface p-4">
        <div className="flex items-center gap-2">
          <Cloud className="h-4 w-4 text-accent" />
          <h2 className="text-sm font-bold text-fg">
            File Backup & Google Drive Sync
          </h2>
        </div>
        <p className="text-xs text-muted">
          Your full history fits in a single portable{' '}
          <code className="rounded bg-surface-2 px-1 py-0.5 text-fg">
            lastrep-data.json
          </code>{' '}
          file. Export manually anytime or sync straight to your own Google
          Drive.
        </p>

        {/* Manual JSON Export / Import + CSV Export */}
        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={handleExportJson}
            className="flex h-11 items-center justify-center gap-1 rounded-xl border border-border bg-surface-2 text-[11px] font-bold text-fg active:scale-95"
          >
            <Download className="h-3.5 w-3.5 text-accent" />
            JSON
          </button>
          <button
            type="button"
            onClick={async () => {
              const all = await db.workouts.toArray();
              const csv = exportWorkoutsToCsv(all, profile.unit);
              triggerCsvDownload(csv);
              trackEvent('csv-export');
              setSyncMsg('Exported lastrep-workouts.csv.');
              setSyncErr('');
            }}
            className="flex h-11 items-center justify-center gap-1 rounded-xl border border-border bg-surface-2 text-[11px] font-bold text-fg active:scale-95"
          >
            <Download className="h-3.5 w-3.5 text-success" />
            CSV
          </button>
          <button
            type="button"
            onClick={() => importRef.current?.click()}
            className="flex h-11 items-center justify-center gap-1 rounded-xl border border-border bg-surface-2 text-[11px] font-bold text-fg active:scale-95"
          >
            <Upload className="h-3.5 w-3.5 text-accent" />
            Import
          </button>
          <input
            ref={importRef}
            type="file"
            accept="application/json,.json"
            onChange={handleImportJson}
            className="hidden"
          />
        </div>

        <div className="flex items-center justify-between text-xs text-muted">
          <span>Import mode:</span>
          <div className="flex gap-1.5">
            {(['merge', 'replace'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setImportMode(m)}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-bold capitalize ${
                  importMode === m
                    ? 'bg-accent/15 text-accent'
                    : 'bg-surface-2 text-muted'
                }`}
              >
                {m}
              </button>
            ))}
          </div>
        </div>

        {/* Google Drive Sync */}
        <div className="space-y-2 rounded-2xl border border-border bg-surface-2/50 p-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-bold text-fg">Google Drive File Sync</span>
            {driveMeta.lastSyncedAt && (
              <span className="text-[11px] text-success">
                Synced{' '}
                {new Date(driveMeta.lastSyncedAt).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </span>
            )}
          </div>

          <label className="block">
            <span className="mb-1 block text-[11px] text-muted">
              Google OAuth Web Client ID (or set VITE_GOOGLE_CLIENT_ID)
            </span>
            <input
              type="text"
              value={googleClientId}
              onChange={(e) => setGoogleClientId(e.target.value)}
              placeholder="123456789-xxxx.apps.googleusercontent.com"
              className="w-full rounded-xl border border-border bg-surface px-3 py-2 font-mono text-[11px] text-fg focus:border-accent focus:outline-none"
            />
          </label>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={handleDriveSync}
              disabled={syncingDrive}
              className="flex h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-accent text-xs font-bold text-accent-fg active:scale-95 disabled:opacity-60"
            >
              <RefreshCw
                className={`h-4 w-4 ${syncingDrive ? 'animate-spin' : ''}`}
              />
              {syncingDrive ? 'Syncing…' : 'Sync with Google Drive'}
            </button>
            {driveMeta.fileId && (
              <button
                type="button"
                onClick={() => {
                  clearDriveConnection();
                  setDriveMeta({});
                  setSyncMsg('Disconnected local Drive sync metadata.');
                }}
                className="rounded-xl border border-border bg-surface px-3 text-xs font-semibold text-muted"
              >
                Reset
              </button>
            )}
          </div>
          <label className="flex cursor-pointer items-center justify-between gap-2 pt-1 text-xs">
            <span className="text-muted">
              Auto-sync after finishing a workout (when signed in)
            </span>
            <input
              type="checkbox"
              checked={Boolean(profile.autoSyncDrive)}
              onChange={(e) =>
                onUpdateProfile({ autoSyncDrive: e.target.checked })
              }
              className="h-4 w-4 accent-accent"
            />
          </label>
        </div>

        {syncMsg && (
          <p className="rounded-xl bg-success/15 px-3 py-2 text-xs text-success">
            {syncMsg}
          </p>
        )}
        {syncErr && (
          <p className="rounded-xl bg-danger/15 px-3 py-2 text-xs text-danger">
            {syncErr}
          </p>
        )}
      </section>

      {/* Diagnostics Log Card */}
      <section className="space-y-2.5 rounded-3xl border border-border bg-surface p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Bug className="h-4 w-4 text-accent" />
            <h2 className="text-sm font-bold text-fg">Diagnostics</h2>
          </div>
          <span className="text-[11px] text-muted">
            {diagLogs.length} {diagLogs.length === 1 ? 'entry' : 'entries'}
          </span>
        </div>
        <p className="text-xs text-muted">
          Recent photo scan timings, model fallbacks, and errors (stored locally;
          API keys and photos are never logged).{' '}
          <span className="font-mono text-[10px] text-fg/70">
            Build: {typeof __APP_BUILD_ID__ !== 'undefined' ? __APP_BUILD_ID__ : 'dev'}
          </span>
        </p>

        {diagLogs.length > 0 ? (
          <div className="max-h-48 space-y-1 overflow-y-auto rounded-2xl border border-border bg-surface-2/60 p-2.5 font-mono text-[10px] leading-relaxed">
            {diagLogs.slice(0, 8).map((entry) => (
              <div key={entry.id} className="break-words text-fg/85">
                <span
                  className={
                    entry.level === 'error'
                      ? 'font-bold text-danger'
                      : entry.level === 'warn'
                        ? 'font-bold text-warn'
                        : 'font-bold text-accent'
                  }
                >
                  [{entry.level.toUpperCase()}]
                </span>{' '}
                <span className="text-muted">
                  {new Date(entry.ts).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  })}
                </span>{' '}
                {entry.message}
              </div>
            ))}
          </div>
        ) : (
          <p className="rounded-2xl border border-dashed border-border px-3 py-2.5 text-center text-xs text-muted">
            No scan logs recorded yet.
          </p>
        )}

        <div className="flex gap-2">
          <button
            type="button"
            onClick={async () => {
              const report = formatDiagnosticReport();
              try {
                await navigator.clipboard.writeText(report);
                setDiagCopiedMsg('Diagnostic report copied to clipboard.');
              } catch {
                setDiagCopiedMsg('Could not access clipboard on this browser.');
              }
            }}
            className="flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl border border-border bg-surface-2 text-xs font-bold text-fg active:scale-95"
          >
            <Copy className="h-3.5 w-3.5 text-accent" />
            Copy Diagnostic Log
          </button>
          <button
            type="button"
            onClick={() => {
              clearDiagnosticLogs();
              setDiagLogs([]);
              setDiagCopiedMsg('Cleared diagnostic logs.');
            }}
            className="rounded-xl border border-border bg-surface-2 px-3 text-xs font-semibold text-muted"
          >
            Clear Logs
          </button>
        </div>
        <button
          type="button"
          onClick={async () => {
            if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
              try {
                const regs = await navigator.serviceWorker.getRegistrations();
                await Promise.all(regs.map((r) => r.update()));
              } catch {
                // Proceed to reload even if update check fails offline
              }
            }
            window.location.reload();
          }}
          className="flex h-10 w-full items-center justify-center gap-1.5 rounded-xl border border-accent/40 bg-accent/10 text-xs font-bold text-accent active:scale-95"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Reload Latest Version
        </button>
        {diagCopiedMsg && (
          <p className="text-xs text-success">{diagCopiedMsg}</p>
        )}
      </section>

      <div className="flex flex-col items-center gap-3 py-2">
        <button
          type="button"
          onClick={() => setShowResetConfirm(true)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-danger/30 bg-danger/10 px-3.5 py-2 text-xs font-semibold text-danger active:scale-95"
        >
          <Trash2 className="h-3.5 w-3.5" />
          Reset All Local Data
        </button>

        <div className="flex items-center justify-center gap-1.5 text-[11px] text-muted">
          <ShieldCheck className="h-3.5 w-3.5 text-success" />
          <span>LastRep · 100% Client-Side PWA · Your data stays yours</span>
        </div>
      </div>

      <ConfirmDialog
        open={showResetConfirm}
        title="Reset all local data?"
        description="This permanently clears all workouts, machines, and check-ins stored on this device. Export a JSON backup first if you want to keep them."
        confirmLabel="Reset Data"
        cancelLabel="Cancel"
        tone="danger"
        onCancel={() => setShowResetConfirm(false)}
        onConfirm={async () => {
          setShowResetConfirm(false);
          await db.transaction(
            'rw',
            [db.profile, db.gyms, db.machines, db.workouts, db.checkIns],
            async () => {
              await Promise.all([
                db.profile.clear(),
                db.gyms.clear(),
                db.machines.clear(),
                db.workouts.clear(),
                db.checkIns.clear(),
              ]);
            },
          );
          resetSeedCache();
          await ensureInitialData();
          setSyncMsg('Cleared all local data and reset LastRep.');
        }}
      />
    </div>
  );
}

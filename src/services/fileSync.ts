import { db, type LastRepDatabase } from '../db/database';
import type {
  CheckIn,
  LastRepBackupFile,
  Gym,
  Machine,
  UserProfile,
  WeightUnit,
  WorkoutSession,
} from '../types/models';

export const BACKUP_FILENAME = 'lastrep-data.json';
export const CSV_FILENAME = 'lastrep-workouts.csv';

function maxIso(dates: Array<string | undefined>): string {
  let latest = 0;
  for (const d of dates) {
    if (!d) continue;
    const t = Date.parse(d);
    if (!Number.isNaN(t) && t > latest) latest = t;
  }
  return latest > 0 ? new Date(latest).toISOString() : new Date().toISOString();
}

export async function exportDatabaseToBackup(
  database: LastRepDatabase = db,
): Promise<LastRepBackupFile> {
  const [profile, gyms, machines, workouts, checkIns] = await Promise.all([
    database.profile.get('default'),
    database.gyms.toArray(),
    database.machines.toArray(),
    database.workouts.toArray(),
    database.checkIns.toArray(),
  ]);

  const now = new Date().toISOString();
  const updatedAt = maxIso([
    profile?.updatedAt,
    ...gyms.map((g) => g.updatedAt),
    ...machines.map((m) => m.updatedAt),
    ...workouts.map((w) => w.updatedAt),
    ...checkIns.map((c) => c.updatedAt),
  ]);

  return {
    schemaVersion: 1,
    app: 'lastrep',
    exportedAt: now,
    updatedAt,
    data: {
      profile,
      gyms,
      machines,
      workouts,
      checkIns,
    },
  };
}

export function validateBackupFile(raw: unknown): LastRepBackupFile {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Invalid backup file: expected JSON object.');
  }
  const obj = raw as Partial<LastRepBackupFile>;
  if (
    (obj.app !== 'lastrep' && obj.app !== 'fitboy') ||
    obj.schemaVersion !== 1 ||
    !obj.data
  ) {
    throw new Error(
      'Unsupported backup format: expected LastRep schemaVersion 1.',
    );
  }
  if (
    !Array.isArray(obj.data.gyms) ||
    !Array.isArray(obj.data.machines) ||
    !Array.isArray(obj.data.workouts) ||
    !Array.isArray(obj.data.checkIns)
  ) {
    throw new Error('Corrupt backup file: missing required data arrays.');
  }
  return obj as LastRepBackupFile;
}

function mergeByIdAndUpdatedAt<T extends { id: string; updatedAt: string }>(
  localItems: T[],
  remoteItems: T[],
): T[] {
  const map = new Map<string, T>();
  for (const item of localItems) {
    map.set(item.id, item);
  }
  for (const remote of remoteItems) {
    const existing = map.get(remote.id);
    if (!existing) {
      map.set(remote.id, remote);
    } else {
      const localTs = Date.parse(existing.updatedAt) || 0;
      const remoteTs = Date.parse(remote.updatedAt) || 0;
      if (remoteTs >= localTs) {
        map.set(remote.id, remote);
      }
    }
  }
  return Array.from(map.values());
}

function mergeProfile(
  local?: UserProfile,
  remote?: UserProfile,
): UserProfile | undefined {
  if (!local) return remote;
  if (!remote) return local;
  const localTs = Date.parse(local.updatedAt) || 0;
  const remoteTs = Date.parse(remote.updatedAt) || 0;
  return remoteTs >= localTs ? remote : local;
}

export interface ImportResult {
  mode: 'merge' | 'replace';
  gymsCount: number;
  machinesCount: number;
  workoutsCount: number;
  checkInsCount: number;
}

export async function importBackupToDatabase(
  rawBackup: unknown,
  mode: 'merge' | 'replace' = 'merge',
  database: LastRepDatabase = db,
): Promise<ImportResult> {
  const backup = validateBackupFile(rawBackup);

  if (mode === 'replace') {
    await database.transaction(
      'rw',
      [
        database.profile,
        database.gyms,
        database.machines,
        database.workouts,
        database.checkIns,
      ],
      async () => {
        await Promise.all([
          database.profile.clear(),
          database.gyms.clear(),
          database.machines.clear(),
          database.workouts.clear(),
          database.checkIns.clear(),
        ]);

        if (backup.data.profile) {
          await database.profile.put(backup.data.profile);
        }
        if (backup.data.gyms.length > 0) {
          await database.gyms.bulkPut(backup.data.gyms);
        }
        if (backup.data.machines.length > 0) {
          await database.machines.bulkPut(backup.data.machines);
        }
        if (backup.data.workouts.length > 0) {
          await database.workouts.bulkPut(backup.data.workouts);
        }
        if (backup.data.checkIns.length > 0) {
          await database.checkIns.bulkPut(backup.data.checkIns);
        }
      },
    );

    return {
      mode,
      gymsCount: backup.data.gyms.length,
      machinesCount: backup.data.machines.length,
      workoutsCount: backup.data.workouts.length,
      checkInsCount: backup.data.checkIns.length,
    };
  }

  const current = await exportDatabaseToBackup(database);
  const mergedProfile = mergeProfile(current.data.profile, backup.data.profile);
  const mergedGyms: Gym[] = mergeByIdAndUpdatedAt(
    current.data.gyms,
    backup.data.gyms,
  );
  const mergedMachines: Machine[] = mergeByIdAndUpdatedAt(
    current.data.machines,
    backup.data.machines,
  );
  const mergedWorkouts: WorkoutSession[] = mergeByIdAndUpdatedAt(
    current.data.workouts,
    backup.data.workouts,
  );
  const mergedCheckIns: CheckIn[] = mergeByIdAndUpdatedAt(
    current.data.checkIns,
    backup.data.checkIns,
  );

  await database.transaction(
    'rw',
    [
      database.profile,
      database.gyms,
      database.machines,
      database.workouts,
      database.checkIns,
    ],
    async () => {
      if (mergedProfile) await database.profile.put(mergedProfile);
      await database.gyms.bulkPut(mergedGyms);
      await database.machines.bulkPut(mergedMachines);
      await database.workouts.bulkPut(mergedWorkouts);
      await database.checkIns.bulkPut(mergedCheckIns);
    },
  );

  return {
    mode,
    gymsCount: mergedGyms.length,
    machinesCount: mergedMachines.length,
    workoutsCount: mergedWorkouts.length,
    checkInsCount: mergedCheckIns.length,
  };
}

export function triggerJsonDownload(backup: LastRepBackupFile): void {
  const blob = new Blob([JSON.stringify(backup, null, 2)], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = BACKUP_FILENAME;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function escapeCsvCell(value: string | number | boolean | undefined): string {
  const str = value === undefined ? '' : String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportWorkoutsToCsv(
  workouts: WorkoutSession[],
  unit: WeightUnit,
): string {
  const headers = [
    'Date',
    'Day',
    'Readiness',
    'Deload',
    'Machine',
    'Set',
    'Warmup',
    'Weight',
    'Unit',
    'Reps',
    'Effort',
    'Pain',
    'Joint',
    'RestSeconds',
    'SetSeconds',
    'Notes',
  ];

  const rows: string[] = [headers.join(',')];
  const completed = workouts
    .filter((w) => Boolean(w.completedAt) && !w.deletedAt)
    .sort(
      (a, b) =>
        new Date(a.completedAt!).getTime() - new Date(b.completedAt!).getTime(),
    );

  for (const w of completed) {
    const date = (w.completedAt ?? w.startedAt).slice(0, 10);
    for (const ex of w.exercises) {
      for (const s of ex.sets) {
        rows.push(
          [
            date,
            w.workoutDay,
            w.readiness ?? '',
            w.isDeload ? 'yes' : 'no',
            ex.machineNameSnapshot,
            s.setNumber,
            s.isWarmup ? 'yes' : 'no',
            s.weight,
            unit,
            s.reps,
            s.effort,
            s.painLevel,
            s.painJoint ?? '',
            s.actualRestSeconds ?? '',
            s.durationSeconds ?? '',
            w.notes ?? '',
          ]
            .map(escapeCsvCell)
            .join(','),
        );
      }
    }
  }

  return rows.join('\n');
}

export function triggerCsvDownload(csv: string): void {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = CSV_FILENAME;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

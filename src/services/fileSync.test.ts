import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { LastRepDatabase } from '../db/database';
import {
  exportDatabaseToBackup,
  importBackupToDatabase,
  validateBackupFile,
} from './fileSync';
import type { LastRepBackupFile } from '../types/models';

describe('fileSync export / import / merge', () => {
  it('rejects invalid backup payloads', () => {
    expect(() => validateBackupFile(null)).toThrow();
    expect(() => validateBackupFile({ app: 'other', schemaVersion: 1 })).toThrow();
  });

  it('merges records by id keeping the newer updatedAt timestamp', async () => {
    const db = new LastRepDatabase(`lastrep_test_merge_${Date.now()}`);
    await db.gyms.put({
      id: 'gym_1',
      name: 'SportCity Old',
      isDefault: true,
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-01T10:00:00.000Z',
    });
    await db.machines.put({
      id: 'mach_local',
      gymId: 'gym_1',
      name: 'Local Chest Press',
      workoutDay: 'upper',
      muscleGroups: ['chest'],
      weightType: 'pin_stack',
      weightStep: 5,
      minReps: 8,
      maxReps: 12,
      targetSets: 3,
      formCues: [],
      createdAt: '2026-12-02T10:00:00.000Z',
      updatedAt: '2026-12-02T10:00:00.000Z',
    });

    const remoteBackup: LastRepBackupFile = {
      schemaVersion: 1,
      app: 'lastrep',
      exportedAt: '2026-12-10T10:00:00.000Z',
      updatedAt: '2026-12-10T10:00:00.000Z',
      data: {
        gyms: [
          {
            id: 'gym_1',
            name: 'SportCity Amsterdam',
            isDefault: true,
            createdAt: '2026-12-01T10:00:00.000Z',
            updatedAt: '2026-12-10T10:00:00.000Z',
          },
        ],
        machines: [
          {
            id: 'mach_remote',
            gymId: 'gym_1',
            name: 'Remote Leg Press',
            workoutDay: 'lower',
            muscleGroups: ['quads'],
            weightType: 'pin_stack',
            weightStep: 5,
            minReps: 8,
            maxReps: 12,
            targetSets: 3,
            formCues: [],
            createdAt: '2026-12-05T10:00:00.000Z',
            updatedAt: '2026-12-05T10:00:00.000Z',
          },
        ],
        workouts: [],
        checkIns: [],
      },
    };

    const result = await importBackupToDatabase(remoteBackup, 'merge', db);
    expect(result.gymsCount).toBe(1);
    expect(result.machinesCount).toBe(2);

    const exported = await exportDatabaseToBackup(db);
    expect(exported.data.gyms[0].name).toBe('SportCity Amsterdam');
    expect(exported.data.machines.map((m) => m.id).sort()).toEqual([
      'mach_local',
      'mach_remote',
    ]);
    await db.delete();
  });

  it('replaces local database cleanly when mode is replace', async () => {
    const db = new LastRepDatabase(`lastrep_test_replace_${Date.now()}`);
    await db.machines.put({
      id: 'mach_old',
      gymId: 'gym_1',
      name: 'Old Machine',
      workoutDay: 'upper',
      muscleGroups: ['back'],
      weightType: 'pin_stack',
      weightStep: 5,
      minReps: 8,
      maxReps: 12,
      targetSets: 3,
      formCues: [],
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-01T10:00:00.000Z',
    });

    const remoteBackup: LastRepBackupFile = {
      schemaVersion: 1,
      app: 'lastrep',
      exportedAt: '2026-12-10T10:00:00.000Z',
      updatedAt: '2026-12-10T10:00:00.000Z',
      data: {
        gyms: [],
        machines: [],
        workouts: [],
        checkIns: [],
      },
    };

    await importBackupToDatabase(remoteBackup, 'replace', db);
    const machines = await db.machines.toArray();
    expect(machines).toHaveLength(0);
    await db.delete();
  });
});

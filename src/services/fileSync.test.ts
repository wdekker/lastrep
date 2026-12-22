import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { LastRepDatabase } from '../db/database';
import {
  exportDatabaseToBackup,
  exportWorkoutsToCsv,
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

  it('preserves deletion tombstones when merging with an older non-deleted record', async () => {
    const db = new LastRepDatabase(`lastrep_test_tomb_${Date.now()}`);
    await db.workouts.put({
      id: 'wk_del',
      gymId: 'gym_1',
      workoutDay: 'upper',
      startedAt: '2026-12-01T10:00:00.000Z',
      completedAt: '2026-12-01T10:30:00.000Z',
      isDeload: false,
      exercises: [],
      deletedAt: '2026-12-12T10:00:00.000Z',
      updatedAt: '2026-12-12T10:00:00.000Z',
    });

    const olderRemoteBackup: FitboyBackupFileLike = {
      schemaVersion: 1,
      app: 'lastrep',
      exportedAt: '2026-12-05T10:00:00.000Z',
      updatedAt: '2026-12-05T10:00:00.000Z',
      data: {
        gyms: [],
        machines: [],
        workouts: [
          {
            id: 'wk_del',
            gymId: 'gym_1',
            workoutDay: 'upper',
            startedAt: '2026-12-01T10:00:00.000Z',
            completedAt: '2026-12-01T10:30:00.000Z',
            isDeload: false,
            exercises: [],
            updatedAt: '2026-12-01T10:30:00.000Z',
          },
        ],
        checkIns: [],
      },
    };

    await importBackupToDatabase(olderRemoteBackup, 'merge', db);
    const wk = await db.workouts.get('wk_del');
    expect(wk?.deletedAt).toBe('2026-12-12T10:00:00.000Z');
    await db.delete();
  });

  it('exports completed non-deleted workouts to properly escaped CSV', () => {
    const csv = exportWorkoutsToCsv(
      [
        {
          id: 'w_keep',
          gymId: 'g1',
          workoutDay: 'lower',
          startedAt: '2026-12-20T10:00:00.000Z',
          completedAt: '2026-12-20T10:40:00.000Z',
          isDeload: false,
          readiness: 'fresh',
          notes: 'Great, "strong" day',
          exercises: [
            {
              id: 'ex1',
              machineId: 'm1',
              machineNameSnapshot: 'Outer Thigh',
              sets: [
                {
                  id: 's1',
                  setNumber: 1,
                  isWarmup: false,
                  weight: 40,
                  reps: 12,
                  effort: 'solid',
                  painLevel: 'none',
                  actualRestSeconds: 90,
                  durationSeconds: 30,
                  loggedAt: '2026-12-20T10:10:00.000Z',
                },
              ],
            },
          ],
          updatedAt: '2026-12-20T10:40:00.000Z',
        },
        {
          id: 'w_gone',
          gymId: 'g1',
          workoutDay: 'upper',
          startedAt: '2026-12-18T10:00:00.000Z',
          completedAt: '2026-12-18T10:40:00.000Z',
          isDeload: false,
          deletedAt: '2026-12-19T10:00:00.000Z',
          exercises: [],
          updatedAt: '2026-12-19T10:00:00.000Z',
        },
      ],
      'kg',
    );

    const lines = csv.split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('Date,Day,Readiness,Deload,Machine');
    expect(lines[1]).toContain('2026-12-20,lower,fresh,no,Outer Thigh,1,no,40,kg,12,solid,none,,90,30,"Great, ""strong"" day"');
  });
});

type FitboyBackupFileLike = LastRepBackupFile;

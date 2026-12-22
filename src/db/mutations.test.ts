import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { LastRepDatabase } from './database';
import {
  mergeMachines,
  softDeleteWorkout,
  updateMachineDetails,
  updateWorkoutNotes,
  updateWorkoutSet,
} from './mutations';

async function seedTestDb() {
  const db = new LastRepDatabase(`lastrep_mut_${Date.now()}_${Math.random()}`);
  const ts = '2026-12-20T10:00:00.000Z';
  await db.machines.bulkPut([
    {
      id: 'm_src',
      gymId: 'g1',
      name: 'Precor Outer Thigh',
      workoutDay: 'lower',
      muscleGroups: ['glutes'],
      weightType: 'pin_stack',
      weightStep: 5,
      minReps: 12,
      maxReps: 15,
      targetSets: 3,
      formCues: [],
      createdAt: ts,
      updatedAt: ts,
    },
    {
      id: 'm_dst',
      gymId: 'g1',
      name: 'Outer Thigh',
      workoutDay: 'lower',
      muscleGroups: ['glutes'],
      weightType: 'pin_stack',
      weightStep: 5,
      minReps: 12,
      maxReps: 15,
      targetSets: 3,
      formCues: [],
      createdAt: ts,
      updatedAt: ts,
    },
  ]);

  await db.workouts.put({
    id: 'w1',
    gymId: 'g1',
    workoutDay: 'lower',
    startedAt: ts,
    completedAt: ts,
    isDeload: false,
    exercises: [
      {
        id: 'ex1',
        machineId: 'm_src',
        machineNameSnapshot: 'Precor Outer Thigh',
        sets: [
          {
            id: 's1',
            setNumber: 1,
            isWarmup: false,
            weight: 35,
            reps: 12,
            effort: 'solid',
            painLevel: 'none',
            loggedAt: ts,
          },
        ],
      },
    ],
    updatedAt: ts,
  });

  await db.checkIns.put({
    id: 'chk1',
    gymId: 'g1',
    checkedInAt: ts,
    source: 'workout',
    workoutId: 'w1',
    updatedAt: ts,
  });

  return db;
}

describe('database mutations', () => {
  it('merges duplicate machines and reassigns workout history snapshots', async () => {
    const db = await seedTestDb();
    await mergeMachines('m_src', 'm_dst', db);

    const src = await db.machines.get('m_src');
    const wk = await db.workouts.get('w1');
    expect(src?.archived).toBe(true);
    expect(src?.deletedAt).toBeDefined();
    expect(wk?.exercises[0].machineId).toBe('m_dst');
    expect(wk?.exercises[0].machineNameSnapshot).toBe('Outer Thigh');
    await db.delete();
  });

  it('renames a machine and updates historical exercise snapshots', async () => {
    const db = await seedTestDb();
    await updateMachineDetails(
      'm_src',
      { name: 'Hip Abductor', setupNotes: 'Seat 3' },
      db,
    );

    const m = await db.machines.get('m_src');
    const wk = await db.workouts.get('w1');
    expect(m?.name).toBe('Hip Abductor');
    expect(m?.setupNotes).toBe('Seat 3');
    expect(wk?.exercises[0].machineNameSnapshot).toBe('Hip Abductor');
    await db.delete();
  });

  it('updates workout notes and edits individual set weight/reps', async () => {
    const db = await seedTestDb();
    await updateWorkoutNotes('w1', 'Felt strong today', db);
    await updateWorkoutSet('w1', 'ex1', 's1', { weight: 40, reps: 14 }, db);

    const wk = await db.workouts.get('w1');
    expect(wk?.notes).toBe('Felt strong today');
    expect(wk?.exercises[0].sets[0].weight).toBe(40);
    expect(wk?.exercises[0].sets[0].reps).toBe(14);
    await db.delete();
  });

  it('soft deletes workout and linked check-in using deletion tombstones', async () => {
    const db = await seedTestDb();
    await softDeleteWorkout('w1', db);

    const wk = await db.workouts.get('w1');
    const chk = await db.checkIns.get('chk1');
    expect(wk?.deletedAt).toBeDefined();
    expect(chk?.deletedAt).toBeDefined();
    await db.delete();
  });
});

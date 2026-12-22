import { db, type LastRepDatabase } from './database';

export async function mergeMachines(
  sourceMachineId: string,
  targetMachineId: string,
  database: LastRepDatabase = db,
): Promise<void> {
  if (sourceMachineId === targetMachineId) return;
  const now = new Date().toISOString();

  await database.transaction(
    'rw',
    [database.machines, database.workouts],
    async () => {
      const source = await database.machines.get(sourceMachineId);
      const target = await database.machines.get(targetMachineId);
      if (!source || !target) {
        throw new Error('Could not find both machines to merge.');
      }

      const allWorkouts = await database.workouts.toArray();
      const modified = [];
      for (const w of allWorkouts) {
        let changed = false;
        const exercises = w.exercises.map((ex) => {
          if (ex.machineId === sourceMachineId) {
            changed = true;
            return {
              ...ex,
              machineId: targetMachineId,
              machineNameSnapshot: target.name,
            };
          }
          return ex;
        });
        if (changed) {
          modified.push({ ...w, exercises, updatedAt: now });
        }
      }

      if (modified.length > 0) {
        await database.workouts.bulkPut(modified);
      }

      await database.machines.put({
        ...source,
        archived: true,
        deletedAt: now,
        updatedAt: now,
      });
    },
  );
}

export async function updateMachineDetails(
  machineId: string,
  patch: {
    name?: string;
    setupNotes?: string;
    isUnilateral?: boolean;
    weightStep?: number;
  },
  database: LastRepDatabase = db,
): Promise<void> {
  const now = new Date().toISOString();
  await database.transaction(
    'rw',
    [database.machines, database.workouts],
    async () => {
      const existing = await database.machines.get(machineId);
      if (!existing) return;

      const nextName = patch.name?.trim() || existing.name;
      await database.machines.put({
        ...existing,
        name: nextName,
        setupNotes:
          patch.setupNotes !== undefined
            ? patch.setupNotes.trim() || undefined
            : existing.setupNotes,
        isUnilateral:
          patch.isUnilateral !== undefined
            ? patch.isUnilateral
            : existing.isUnilateral,
        weightStep:
          patch.weightStep !== undefined && patch.weightStep > 0
            ? patch.weightStep
            : existing.weightStep,
        updatedAt: now,
      });

      if (nextName !== existing.name) {
        const allWorkouts = await database.workouts.toArray();
        const modified = [];
        for (const w of allWorkouts) {
          let changed = false;
          const exercises = w.exercises.map((ex) => {
            if (ex.machineId === machineId) {
              changed = true;
              return { ...ex, machineNameSnapshot: nextName };
            }
            return ex;
          });
          if (changed) {
            modified.push({ ...w, exercises, updatedAt: now });
          }
        }
        if (modified.length > 0) {
          await database.workouts.bulkPut(modified);
        }
      }
    },
  );
}

export async function updateWorkoutNotes(
  workoutId: string,
  notes: string,
  database: LastRepDatabase = db,
): Promise<void> {
  const existing = await database.workouts.get(workoutId);
  if (!existing) return;
  await database.workouts.put({
    ...existing,
    notes: notes.trim() || undefined,
    updatedAt: new Date().toISOString(),
  });
}

export async function updateWorkoutSet(
  workoutId: string,
  exerciseId: string,
  setId: string,
  patch: { weight?: number; reps?: number },
  database: LastRepDatabase = db,
): Promise<void> {
  const existing = await database.workouts.get(workoutId);
  if (!existing) return;
  const now = new Date().toISOString();

  await database.workouts.put({
    ...existing,
    exercises: existing.exercises.map((ex) =>
      ex.id === exerciseId
        ? {
            ...ex,
            sets: ex.sets.map((s) =>
              s.id === setId
                ? {
                    ...s,
                    weight:
                      patch.weight !== undefined
                        ? Math.max(0, patch.weight)
                        : s.weight,
                    reps:
                      patch.reps !== undefined
                        ? Math.max(1, Math.round(patch.reps))
                        : s.reps,
                  }
                : s,
            ),
          }
        : ex,
    ),
    updatedAt: now,
  });
}

export async function softDeleteWorkout(
  workoutId: string,
  database: LastRepDatabase = db,
): Promise<void> {
  const now = new Date().toISOString();
  await database.transaction(
    'rw',
    [database.workouts, database.checkIns],
    async () => {
      const existing = await database.workouts.get(workoutId);
      if (existing) {
        await database.workouts.put({
          ...existing,
          deletedAt: now,
          updatedAt: now,
        });
      }
      const checkIns = await database.checkIns.toArray();
      const linked = checkIns.filter((c) => c.workoutId === workoutId);
      if (linked.length > 0) {
        await database.checkIns.bulkPut(
          linked.map((c) => ({ ...c, deletedAt: now, updatedAt: now })),
        );
      }
    },
  );
}

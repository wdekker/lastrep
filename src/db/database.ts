import Dexie, { type Table } from 'dexie';
import type {
  CheckIn,
  Gym,
  Machine,
  UserProfile,
  WorkoutSession,
} from '../types/models';

export class LastRepDatabase extends Dexie {
  profile!: Table<UserProfile, string>;
  gyms!: Table<Gym, string>;
  machines!: Table<Machine, string>;
  workouts!: Table<WorkoutSession, string>;
  checkIns!: Table<CheckIn, string>;

  constructor(name = 'lastrep_db') {
    super(name);
    this.version(1).stores({
      profile: 'id',
      gyms: 'id, name, isDefault',
      machines: 'id, gymId, workoutDay, name, archived',
      workouts: 'id, startedAt, completedAt, workoutDay, gymId',
      checkIns: 'id, checkedInAt, gymId',
    });
  }
}

export const db = new LastRepDatabase();

export function createId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

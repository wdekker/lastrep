import { db } from './database';
import type { Gym, UserProfile } from '../types/models';

let initPromise: Promise<void> | null = null;

/**
 * Seeds only the user's initial profile and default gym (SportCity).
 * Guarded by a singleton promise so React StrictMode double-effects never race.
 * Machines are intentionally NOT pre-seeded — they are discovered dynamically
 * as the user snaps photos of machines in the gym.
 */
export function ensureInitialData(): Promise<void> {
  if (!initPromise) {
    initPromise = runSeed().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}

export function resetSeedCache(): void {
  initPromise = null;
}

async function runSeed(): Promise<void> {
  const existingProfile = await db.profile.get('default');
  if (existingProfile) return;

  const now = new Date().toISOString();

  const defaultGym: Gym = {
    id: 'gym_sportcity_default',
    name: 'SportCity',
    locationLabel: 'My Club',
    isDefault: true,
    createdAt: now,
    updatedAt: now,
  };

  const defaultProfile: UserProfile = {
    id: 'default',
    displayName: 'Athlete',
    unit: 'kg',
    weeklyGoal: 3,
    nextWorkoutDay: 'upper',
    defaultRestSeconds: 90,
    jointSensitivities: [],
    theme: 'dark',
    onboardingCompleted: false,
    createdAt: now,
    updatedAt: now,
  };

  await db.transaction('rw', [db.profile, db.gyms], async () => {
    const doubleCheck = await db.profile.get('default');
    if (doubleCheck) return;
    await db.profile.put(defaultProfile);
    await db.gyms.put(defaultGym);
  });
}

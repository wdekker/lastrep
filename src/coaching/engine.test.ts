import { describe, expect, it } from 'vitest';
import {
  computeSessionStats,
  estimateOneRepMax,
  getMachineRecommendation,
  getWarmupSets,
  getWeeklyCoachOverview,
  roundToStep,
} from './engine';
import {
  getNextWorkoutDay,
  getWorkoutDayLabel,
  type CheckIn,
  type Machine,
  type SetLog,
  type UserProfile,
  type WorkoutSession,
} from '../types/models';

const baseProfile: UserProfile = {
  id: 'default',
  displayName: 'Willem',
  unit: 'kg',
  weeklyGoal: 3,
  nextWorkoutDay: 'upper',
  defaultRestSeconds: 90,
  jointSensitivities: [],
  theme: 'dark',
  onboardingCompleted: true,
  createdAt: '2026-10-01T10:00:00.000Z',
  updatedAt: '2026-10-01T10:00:00.000Z',
};

const chestPress: Machine = {
  id: 'mach_chest',
  gymId: 'gym_1',
  name: 'Seated Chest Press',
  workoutDay: 'upper',
  muscleGroups: ['chest', 'triceps'],
  weightType: 'pin_stack',
  weightStep: 5,
  defaultWeight: 40,
  minReps: 8,
  maxReps: 12,
  targetSets: 3,
  formCues: [],
  createdAt: '2026-10-01T10:00:00.000Z',
  updatedAt: '2026-10-01T10:00:00.000Z',
};

const preacherCurl: Machine = {
  id: 'mach_curl',
  gymId: 'gym_1',
  name: 'Preacher Bicep Curl',
  workoutDay: 'both',
  muscleGroups: ['biceps', 'forearms'],
  weightType: 'pin_stack',
  weightStep: 2.5,
  defaultWeight: 20,
  minReps: 10,
  maxReps: 15,
  targetSets: 3,
  formCues: [],
  createdAt: '2026-10-01T10:00:00.000Z',
  updatedAt: '2026-10-01T10:00:00.000Z',
};

function makeSet(overrides: Partial<SetLog> = {}): SetLog {
  return {
    id: `set_${Math.random().toString(36).slice(2, 7)}`,
    setNumber: 1,
    isWarmup: false,
    weight: 50,
    reps: 12,
    effort: 'solid',
    painLevel: 'none',
    loggedAt: '2026-12-16T10:00:00.000Z',
    ...overrides,
  };
}

function makeWorkout(
  dateIso: string,
  workoutDay: 'upper' | 'lower',
  machine: Machine,
  sets: SetLog[],
  isDeload = false,
): WorkoutSession {
  return {
    id: `wk_${dateIso}`,
    gymId: 'gym_1',
    workoutDay,
    startedAt: dateIso,
    completedAt: dateIso,
    isDeload,
    exercises: [
      {
        id: `ex_${dateIso}`,
        machineId: machine.id,
        machineNameSnapshot: machine.name,
        sets,
      },
    ],
    updatedAt: dateIso,
  };
}

describe('coaching engine utilities', () => {
  it('rounds weights to exact machine increments', () => {
    expect(roundToStep(43.2, 5)).toBe(45);
    expect(roundToStep(41.2, 5)).toBe(40);
    expect(roundToStep(21.4, 2.5)).toBe(22.5);
    expect(roundToStep(0, 5)).toBe(0);
  });

  it('generates sensible warm-up sets for heavier loads', () => {
    const warmups = getWarmupSets(60, 5);
    expect(warmups).toEqual([
      { weight: 30, reps: 10 },
      { weight: 45, reps: 5 },
    ]);
    expect(getWarmupSets(10, 5)).toEqual([]);
  });

  it('estimates 1RM cleanly', () => {
    expect(estimateOneRepMax(60, 10)).toBe(80);
    expect(estimateOneRepMax(100, 1)).toBe(100);
  });

  it('computes active duration, pauses, and average rest times', () => {
    const session: WorkoutSession = {
      id: 'wk_tel',
      gymId: 'gym_1',
      workoutDay: 'upper',
      startedAt: '2026-12-21T10:00:00.000Z',
      completedAt: '2026-12-21T10:45:00.000Z',
      isDeload: false,
      pauses: [
        {
          pausedAt: '2026-12-21T10:20:00.000Z',
          resumedAt: '2026-12-21T10:25:00.000Z',
          durationSeconds: 300,
        },
      ],
      exercises: [
        {
          id: 'ex_1',
          machineId: 'mach_chest',
          machineNameSnapshot: 'Seated Chest Press',
          sets: [
            makeSet({ weight: 50, reps: 10 }),
            makeSet({ weight: 50, reps: 10, actualRestSeconds: 90 }),
            makeSet({ weight: 50, reps: 10, actualRestSeconds: 110 }),
          ],
        },
      ],
      updatedAt: '2026-12-21T10:45:00.000Z',
    };

    const stats = computeSessionStats(session);
    expect(stats.elapsedSeconds).toBe(2700);
    expect(stats.totalPauseSeconds).toBe(300);
    expect(stats.activeDurationSeconds).toBe(2400);
    expect(stats.avgRestSeconds).toBe(100);
    expect(stats.totalWorkingSets).toBe(3);
    expect(stats.totalVolume).toBe(1500);
  });
});

describe('machine progression & injury prevention', () => {
  const now = new Date('2026-12-18T12:00:00.000Z');

  it('gives a conservative baseline for a brand-new machine', () => {
    const rec = getMachineRecommendation({
      machine: chestPress,
      workouts: [],
      machines: [chestPress],
      workoutDay: 'upper',
      profile: baseProfile,
      now,
    });
    expect(rec.status).toBe('baseline');
    expect(rec.targetWeight).toBe(40);
    expect(rec.targetSets).toBe(3);
  });

  it('progresses weight by 1 increment after hitting all maxReps cleanly', () => {
    const w = makeWorkout('2026-12-16T10:00:00.000Z', 'upper', chestPress, [
      makeSet({ weight: 50, reps: 12, effort: 'solid' }),
      makeSet({ weight: 50, reps: 12, effort: 'solid' }),
      makeSet({ weight: 50, reps: 12, effort: 'easy' }),
    ]);

    const rec = getMachineRecommendation({
      machine: chestPress,
      workouts: [w],
      machines: [chestPress],
      workoutDay: 'upper',
      profile: baseProfile,
      now,
    });

    expect(rec.status).toBe('progress');
    expect(rec.targetWeight).toBe(55);
    expect(rec.targetMinReps).toBe(8);
  });

  it('applies no-ego >10% jump cap on lighter loads by asking for buffer reps first', () => {
    const w = makeWorkout('2026-12-16T10:00:00.000Z', 'upper', chestPress, [
      makeSet({ weight: 25, reps: 12, effort: 'solid' }),
      makeSet({ weight: 25, reps: 12, effort: 'solid' }),
      makeSet({ weight: 25, reps: 12, effort: 'solid' }),
    ]);

    const rec = getMachineRecommendation({
      machine: chestPress,
      workouts: [w],
      machines: [chestPress],
      workoutDay: 'upper',
      profile: baseProfile,
      now,
    });

    expect(rec.status).toBe('build_reps');
    expect(rec.targetWeight).toBe(25);
    expect(rec.targetMaxReps).toBe(14);
  });

  it('holds weight when mild pain was logged on last session', () => {
    const w = makeWorkout('2026-12-16T10:00:00.000Z', 'upper', chestPress, [
      makeSet({ weight: 50, reps: 12, effort: 'solid' }),
      makeSet({
        weight: 50,
        reps: 12,
        effort: 'solid',
        painLevel: 'mild',
        painJoint: 'shoulder',
      }),
      makeSet({ weight: 50, reps: 12, effort: 'solid' }),
    ]);

    const rec = getMachineRecommendation({
      machine: chestPress,
      workouts: [w],
      machines: [chestPress],
      workoutDay: 'upper',
      profile: baseProfile,
      now,
    });

    expect(rec.status).toBe('hold');
    expect(rec.targetWeight).toBe(50);
    expect(rec.reason.toLowerCase()).toContain('shoulder');
  });

  it('drops weight by ~15% and caps sets after sharp pain', () => {
    const w = makeWorkout('2026-12-16T10:00:00.000Z', 'upper', chestPress, [
      makeSet({
        weight: 60,
        reps: 6,
        effort: 'near_limit',
        painLevel: 'sharp',
        painJoint: 'shoulder',
      }),
    ]);

    const rec = getMachineRecommendation({
      machine: chestPress,
      workouts: [w],
      machines: [chestPress],
      workoutDay: 'upper',
      profile: baseProfile,
      now,
    });

    expect(rec.status).toBe('caution');
    expect(rec.targetWeight).toBe(50);
    expect(rec.targetSets).toBe(2);
  });

  it('applies arm/elbow overlap protection on Lower day after recent Upper arm work', () => {
    const recentUpperArms = makeWorkout(
      '2026-12-16T10:00:00.000Z',
      'upper',
      preacherCurl,
      [
        makeSet({ weight: 20, reps: 15, effort: 'solid' }),
        makeSet({ weight: 20, reps: 15, effort: 'solid' }),
        makeSet({ weight: 20, reps: 15, effort: 'solid' }),
      ],
    );

    const rec = getMachineRecommendation({
      machine: preacherCurl,
      workouts: [recentUpperArms],
      machines: [chestPress, preacherCurl],
      workoutDay: 'lower',
      profile: baseProfile,
      now,
    });

    expect(rec.status).toBe('hold');
    expect(rec.targetSets).toBe(2);
    expect(rec.targetMinReps).toBeGreaterThanOrEqual(12);
    expect(rec.safetyNote).toBeDefined();
  });

  it('applies return-from-break ramp when >10 days have passed', () => {
    const oldSession = makeWorkout(
      '2026-12-01T10:00:00.000Z',
      'upper',
      chestPress,
      [
        makeSet({ weight: 60, reps: 12, effort: 'solid' }),
        makeSet({ weight: 60, reps: 12, effort: 'solid' }),
        makeSet({ weight: 60, reps: 12, effort: 'solid' }),
      ],
    );

    const rec = getMachineRecommendation({
      machine: chestPress,
      workouts: [oldSession],
      machines: [chestPress],
      workoutDay: 'upper',
      profile: baseProfile,
      now,
    });

    expect(rec.status).toBe('ramp');
    expect(rec.targetWeight).toBe(55);
  });

  it('drops to ~80% weight on explicit deload session', () => {
    const recent = makeWorkout('2026-12-16T10:00:00.000Z', 'upper', chestPress, [
      makeSet({ weight: 60, reps: 10, effort: 'solid' }),
      makeSet({ weight: 60, reps: 10, effort: 'solid' }),
      makeSet({ weight: 60, reps: 10, effort: 'solid' }),
    ]);

    const rec = getMachineRecommendation({
      machine: chestPress,
      workouts: [recent],
      machines: [chestPress],
      workoutDay: 'upper',
      isDeload: true,
      profile: baseProfile,
      now,
    });

    expect(rec.status).toBe('deload');
    expect(rec.targetWeight).toBe(50);
    expect(rec.targetSets).toBe(2);
  });
});

describe('weekly coach overview', () => {
  it('calculates weekly goal progress, streak, and 5-week deload nudge', () => {
    const now = new Date('2026-12-18T12:00:00.000Z'); // Friday of W51 2026
    const dates = [
      // W51 (current week): 2 sessions
      '2026-12-14T10:00:00.000Z',
      '2026-12-16T10:00:00.000Z',
      // W50: 3 sessions
      '2026-12-07T10:00:00.000Z',
      '2026-12-09T10:00:00.000Z',
      '2026-12-11T10:00:00.000Z',
      // W49: 3 sessions
      '2026-11-30T10:00:00.000Z',
      '2026-12-02T10:00:00.000Z',
      '2026-12-04T10:00:00.000Z',
      // W48: 2 sessions
      '2026-11-23T10:00:00.000Z',
      '2026-11-25T10:00:00.000Z',
      // W47: 2 sessions
      '2026-11-16T10:00:00.000Z',
      '2026-11-18T10:00:00.000Z',
    ];

    const workouts: WorkoutSession[] = dates.map((d, idx) =>
      makeWorkout(d, idx % 2 === 0 ? 'upper' : 'lower', chestPress, [
        makeSet({ weight: 50, reps: 10 }),
      ]),
    );
    const checkIns: CheckIn[] = [];

    const overview = getWeeklyCoachOverview({
      workouts,
      checkIns,
      machines: [chestPress],
      profile: baseProfile,
      now,
    });

    expect(overview.thisWeekSessions).toBe(2);
    expect(overview.weeklyStreak).toBe(2); // W50 and W49 met goal of 3
    expect(overview.consecutiveTrainingWeeks).toBe(5);
    expect(overview.deloadRecommended).toBe(true);
  });

  it('rotates workout days across all split types', () => {
    expect(getNextWorkoutDay('upper_lower', 'upper')).toBe('lower');
    expect(getNextWorkoutDay('upper_lower', 'lower')).toBe('upper');
    expect(getNextWorkoutDay('upper_lower', 'push')).toBe('upper');

    expect(getNextWorkoutDay('ppl', 'push')).toBe('pull');
    expect(getNextWorkoutDay('ppl', 'pull')).toBe('legs');
    expect(getNextWorkoutDay('ppl', 'legs')).toBe('push');
    expect(getNextWorkoutDay('ppl', 'upper')).toBe('push');

    expect(getNextWorkoutDay('full_body', 'full')).toBe('full');
    expect(getNextWorkoutDay('full_body', 'lower')).toBe('full');

    expect(getWorkoutDayLabel('push')).toBe('Push');
    expect(getWorkoutDayLabel('full')).toBe('Full Body');
    expect(getWorkoutDayLabel('upper')).toBe('Upper Body');
  });
});

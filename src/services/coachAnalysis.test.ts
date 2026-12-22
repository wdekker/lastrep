import { afterEach, describe, expect, it, vi } from 'vitest';
import { getWeeklyCoachOverview } from '../coaching/engine';
import type { Machine, UserProfile, WorkoutSession } from '../types/models';
import {
  buildExerciseHistorySummary,
  buildGlobalHistorySummary,
  generateExerciseHistoryAdvice,
  generateGlobalCoachAnalysis,
} from './coachAnalysis';

const profile: UserProfile = {
  id: 'default',
  displayName: 'Willem',
  unit: 'kg',
  weeklyGoal: 3,
  nextWorkoutDay: 'lower',
  defaultRestSeconds: 90,
  jointSensitivities: ['elbow'],
  theme: 'dark',
  onboardingCompleted: true,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-20T10:00:00.000Z',
};

const machine: Machine = {
  id: 'mach_outer',
  gymId: 'gym_1',
  name: 'Outer Thigh',
  workoutDay: 'lower',
  muscleGroups: ['glutes'],
  weightType: 'pin_stack',
  weightStep: 5,
  defaultWeight: 35,
  minReps: 12,
  maxReps: 15,
  targetSets: 3,
  formCues: ['Pause 1s at peak'],
  photoDataUrl: 'data:image/jpeg;base64,HUGE_PHOTO_SHOULD_NOT_BE_INCLUDED',
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
};

const workouts: WorkoutSession[] = [
  {
    id: 'wk_1',
    gymId: 'gym_1',
    workoutDay: 'lower',
    startedAt: '2026-12-15T10:00:00.000Z',
    completedAt: '2026-12-15T10:40:00.000Z',
    isDeload: false,
    exercises: [
      {
        id: 'ex_1',
        machineId: 'mach_outer',
        machineNameSnapshot: 'Outer Thigh',
        sets: [
          {
            id: 's1',
            setNumber: 1,
            isWarmup: false,
            weight: 35,
            reps: 13,
            effort: 'solid',
            painLevel: 'none',
            loggedAt: '2026-12-15T10:10:00.000Z',
          },
          {
            id: 's2',
            setNumber: 2,
            isWarmup: false,
            weight: 35,
            reps: 12,
            effort: 'solid',
            painLevel: 'none',
            actualRestSeconds: 95,
            durationSeconds: 32,
            loggedAt: '2026-12-15T10:12:00.000Z',
          },
        ],
      },
    ],
    updatedAt: '2026-12-15T10:40:00.000Z',
  },
  {
    id: 'wk_2',
    gymId: 'gym_1',
    workoutDay: 'lower',
    startedAt: '2026-12-20T10:00:00.000Z',
    completedAt: '2026-12-20T10:42:00.000Z',
    isDeload: false,
    exercises: [
      {
        id: 'ex_2',
        machineId: 'mach_outer',
        machineNameSnapshot: 'Outer Thigh',
        sets: [
          {
            id: 's3',
            setNumber: 1,
            isWarmup: false,
            weight: 40,
            reps: 12,
            effort: 'solid',
            painLevel: 'none',
            loggedAt: '2026-12-20T10:10:00.000Z',
          },
        ],
      },
    ],
    updatedAt: '2026-12-20T10:42:00.000Z',
  },
];

describe('coachAnalysis', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('builds a compact global summary without photoDataUrl and computes trends', () => {
    const overview = getWeeklyCoachOverview({
      workouts,
      checkIns: [],
      machines: [machine],
      profile,
      now: new Date('2026-12-22T10:00:00.000Z'),
    });

    const summary = buildGlobalHistorySummary({
      profile,
      machines: [machine],
      workouts,
      overview,
    });

    expect(summary.completedCount).toBe(2);
    expect(summary.dataFingerprint).toBe('2:2026-12-20T10:42:00.000Z');
    expect(summary.machineTrends[0]).toMatchObject({
      name: 'Outer Thigh',
      sessions: 2,
      firstWeight: 35,
      latestWeight: 40,
    });
    expect(JSON.stringify(summary)).not.toContain('HUGE_PHOTO');
  });

  it('builds per-exercise history summary newest-first with exact set telemetry', () => {
    const summary = buildExerciseHistorySummary({
      machine,
      workouts,
      profile,
      workoutDay: 'lower',
    });

    expect(summary.sessionCount).toBe(2);
    expect(summary.historySessions[0].date).toBe('2026-12-20');
    expect(summary.historySessions[1].sets).toHaveLength(2);
    expect(summary.historySessions[1].sets).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ actualRestSeconds: 95, durationSeconds: 32 }),
      ]),
    );
  });

  it('returns null from generateExerciseHistoryAdvice when a machine has no completed history', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const result = await generateExerciseHistoryAdvice({
      machine,
      workouts: [],
      profile,
      workoutDay: 'lower',
      apiKey: 'AIzaTest',
    });
    expect(result).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('parses valid JSON from generateGlobalCoachAnalysis and generateExerciseHistoryAdvice', async () => {
    const overview = getWeeklyCoachOverview({
      workouts,
      checkIns: [],
      machines: [machine],
      profile,
      now: new Date('2026-12-22T10:00:00.000Z'),
    });

    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        headline: 'Clean Lower Body Momentum',
                        summary:
                          'Outer Thigh progressed cleanly from 35 kg to 40 kg across 2 sessions.',
                        strengths: ['Consistent 5 kg jump with solid effort'],
                        focusNext: ['Build 40 kg toward 3×15 reps'],
                        injuryWatch: 'Zero pain logged; keep elbow volume modest.',
                        restAndPacingNote: '95s rest looks right on target.',
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        actionCue: 'Add 1 rep at 40 kg',
                        advice:
                          'You moved up from 35 kg to 40 kg × 12 cleanly on Dec 20. Aim for 13 reps with 90s rest today.',
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );

    const globalRes = await generateGlobalCoachAnalysis({
      profile,
      machines: [machine],
      workouts,
      overview,
      apiKey: 'AIzaTest',
    });
    expect(globalRes.headline).toBe('Clean Lower Body Momentum');
    expect(globalRes.modelUsed).toBe('gemini-3.5-flash-lite');

    const exRes = await generateExerciseHistoryAdvice({
      machine,
      workouts,
      profile,
      workoutDay: 'lower',
      apiKey: 'AIzaTest',
    });
    expect(exRes?.actionCue).toBe('Add 1 rep at 40 kg');
    expect(exRes?.advice).toContain('40 kg');
  });
});

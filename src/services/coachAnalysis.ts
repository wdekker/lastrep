import {
  computeSessionStats,
  estimateOneRepMax,
  type WeeklyCoachOverview,
} from '../coaching/engine';
import {
  buildExerciseHistoryAdvicePrompt,
  buildGlobalCoachAnalysisPrompt,
} from '../prompts';
import type {
  Machine,
  UserProfile,
  WorkoutDay,
  WorkoutSession,
} from '../types/models';
import { callGeminiJsonText } from './geminiVision';

const GLOBAL_ANALYSIS_CACHE_KEY = 'lastrep_global_coach_analysis';
const EXERCISE_ADVICE_CACHE_KEY = 'lastrep_exercise_advice_cache';
const MAX_EXERCISE_CACHE_ENTRIES = 30;

export interface GlobalCoachAnalysis {
  headline: string;
  summary: string;
  strengths: string[];
  focusNext: string[];
  injuryWatch: string;
  restAndPacingNote: string;
  generatedAt: string;
  modelUsed: string;
  dataFingerprint: string;
}

export interface ExerciseHistoryAdvice {
  machineId: string;
  actionCue: string;
  advice: string;
  generatedAt: string;
  modelUsed: string;
  dataFingerprint: string;
}

export function buildGlobalHistorySummary(params: {
  profile: UserProfile;
  machines: Machine[];
  workouts: WorkoutSession[];
  overview: WeeklyCoachOverview;
}): {
  dataFingerprint: string;
  completedCount: number;
  profile: Record<string, unknown>;
  weeklyOverview: Record<string, unknown>;
  recentWorkouts: Array<Record<string, unknown>>;
  machineTrends: Array<Record<string, unknown>>;
} {
  const { profile, machines, workouts, overview } = params;
  const completed = workouts
    .filter((w) => Boolean(w.completedAt) && !w.deletedAt)
    .sort(
      (a, b) =>
        new Date(b.completedAt!).getTime() - new Date(a.completedAt!).getTime(),
    );

  const latestCompletedAt = completed[0]?.completedAt ?? 'none';
  const dataFingerprint = `${completed.length}:${latestCompletedAt}`;

  const recentWorkouts = completed.slice(0, 12).map((w) => {
    const stats = computeSessionStats(w);
    return {
      date: (w.completedAt ?? w.startedAt).slice(0, 10),
      day: w.workoutDay,
      isDeload: w.isDeload,
      ...(w.readiness ? { readiness: w.readiness } : {}),
      activeMinutes: Math.round(stats.activeDurationSeconds / 60),
      pauseMinutes: Math.round(stats.totalPauseSeconds / 60),
      avgRestSeconds: stats.avgRestSeconds,
      exercises: w.exercises.map((ex) => {
        const working = ex.sets.filter((s) => !s.isWarmup);
        const painSets = working.filter((s) => s.painLevel !== 'none');
        return {
          name: ex.machineNameSnapshot,
          workingSets: working.length,
          bestWeight:
            working.length > 0 ? Math.max(...working.map((s) => s.weight)) : 0,
          reps: working.map((s) => s.reps),
          efforts: working.map((s) => s.effort),
          painFlags: painSets.map((s) => ({
            level: s.painLevel,
            joint: s.painJoint ?? 'unknown',
          })),
        };
      }),
    };
  });

  // Build compact per-machine trend summaries (strictly no photoDataUrl)
  const chronological = [...completed].reverse();
  const machineTrends: Array<Record<string, unknown>> = [];

  for (const m of machines.filter((item) => !item.archived && !item.deletedAt)) {
    const sessions = chronological
      .map((w) => ({
        date: (w.completedAt ?? w.startedAt).slice(0, 10),
        ex: w.exercises.find((e) => e.machineId === m.id),
      }))
      .filter((item) => item.ex && item.ex.sets.some((s) => !s.isWarmup));

    if (sessions.length === 0) continue;

    const extractBest = (
      exSets: NonNullable<(typeof sessions)[number]['ex']>['sets'],
    ) => {
      const working = exSets.filter((s) => !s.isWarmup);
      const bestWeight = Math.max(...working.map((s) => s.weight));
      const bestE1rm = Math.max(
        ...working.map((s) => estimateOneRepMax(s.weight, s.reps)),
      );
      return { bestWeight, bestE1rm, working };
    };

    const first = extractBest(sessions[0].ex!.sets);
    const latest = extractBest(sessions[sessions.length - 1].ex!.sets);
    const painCount = sessions.reduce(
      (sum, s) =>
        sum +
        s.ex!.sets.filter((st) => !st.isWarmup && st.painLevel !== 'none')
          .length,
      0,
    );

    machineTrends.push({
      name: m.name,
      workoutDay: m.workoutDay,
      muscleGroups: m.muscleGroups,
      sessions: sessions.length,
      firstDate: sessions[0].date,
      latestDate: sessions[sessions.length - 1].date,
      firstWeight: first.bestWeight,
      latestWeight: latest.bestWeight,
      firstE1rm: first.bestE1rm,
      latestE1rm: latest.bestE1rm,
      painFlags: painCount,
    });
  }

  return {
    dataFingerprint,
    completedCount: completed.length,
    profile: {
      unit: profile.unit,
      weeklyGoal: profile.weeklyGoal,
      defaultRestSeconds: profile.defaultRestSeconds,
      jointSensitivities: profile.jointSensitivities,
      nextWorkoutDay: profile.nextWorkoutDay,
    },
    weeklyOverview: {
      thisWeekSessions: overview.thisWeekSessions,
      weeklyGoal: overview.weeklyGoal,
      weeklyStreak: overview.weeklyStreak,
      daysSinceLastWorkout: overview.daysSinceLastWorkout,
      consecutiveTrainingWeeks: overview.consecutiveTrainingWeeks,
      deloadRecommended: overview.deloadRecommended,
      weeklyArmSets: overview.weeklyArmSets,
      muscleVolume7d: overview.muscleVolume7d,
      recentPainAlerts: overview.recentPainAlerts.map((a) => ({
        joint: a.joint,
        level: a.level,
        machineName: a.machineName,
        date: a.date.slice(0, 10),
      })),
    },
    recentWorkouts,
    machineTrends,
  };
}

export function buildExerciseHistorySummary(params: {
  machine: Machine;
  workouts: WorkoutSession[];
  profile: UserProfile;
  workoutDay: WorkoutDay;
}): {
  dataFingerprint: string;
  sessionCount: number;
  machine: Record<string, unknown>;
  historySessions: Array<Record<string, unknown>>;
} {
  const { machine, workouts, workoutDay } = params;
  const completed = workouts
    .filter((w) => Boolean(w.completedAt) && !w.deletedAt)
    .sort(
      (a, b) =>
        new Date(b.completedAt!).getTime() - new Date(a.completedAt!).getTime(),
    );

  const matching: Array<{
    completedAt: string;
    day: WorkoutDay;
    isDeload: boolean;
    sets: Array<{
      weight: number;
      reps: number;
      effort: string;
      painLevel: string;
      painJoint?: string;
      actualRestSeconds?: number;
      durationSeconds?: number;
    }>;
  }> = [];

  for (const w of completed) {
    const ex = w.exercises.find((e) => e.machineId === machine.id);
    if (!ex) continue;
    const working = ex.sets.filter((s) => !s.isWarmup);
    if (working.length === 0) continue;
    matching.push({
      completedAt: w.completedAt!,
      day: w.workoutDay,
      isDeload: w.isDeload,
      sets: working.map((s) => ({
        weight: s.weight,
        reps: s.reps,
        effort: s.effort,
        painLevel: s.painLevel,
        ...(s.painJoint ? { painJoint: s.painJoint } : {}),
        ...(s.actualRestSeconds != null
          ? { actualRestSeconds: s.actualRestSeconds }
          : {}),
        ...(s.durationSeconds != null
          ? { durationSeconds: s.durationSeconds }
          : {}),
      })),
    });
  }

  const latestDate = matching[0]?.completedAt ?? 'none';
  const dataFingerprint = `${machine.id}:${workoutDay}:${matching.length}:${latestDate}`;

  return {
    dataFingerprint,
    sessionCount: matching.length,
    machine: {
      name: machine.name,
      muscleGroups: machine.muscleGroups,
      weightStep: machine.weightStep,
      targetSets: machine.targetSets,
      minReps: machine.minReps,
      maxReps: machine.maxReps,
    },
    historySessions: matching.slice(0, 6).map((item) => ({
      date: item.completedAt.slice(0, 10),
      day: item.day,
      isDeload: item.isDeload,
      sets: item.sets,
    })),
  };
}

export function getCachedGlobalAnalysis(
  expectedFingerprint?: string,
): GlobalCoachAnalysis | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(GLOBAL_ANALYSIS_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as GlobalCoachAnalysis;
    if (!parsed?.headline || !parsed?.summary) return null;
    if (expectedFingerprint && parsed.dataFingerprint !== expectedFingerprint) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function saveGlobalAnalysisCache(analysis: GlobalCoachAnalysis): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(GLOBAL_ANALYSIS_CACHE_KEY, JSON.stringify(analysis));
  } catch {
    // Ignore storage quota errors
  }
}

export function getCachedExerciseAdvice(
  machineId: string,
  expectedFingerprint?: string,
): ExerciseHistoryAdvice | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(EXERCISE_ADVICE_CACHE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, ExerciseHistoryAdvice>;
    const entry = map[machineId];
    if (!entry?.actionCue || !entry?.advice) return null;
    if (expectedFingerprint && entry.dataFingerprint !== expectedFingerprint) {
      return null;
    }
    return entry;
  } catch {
    return null;
  }
}

function saveExerciseAdviceCache(advice: ExerciseHistoryAdvice): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const raw = localStorage.getItem(EXERCISE_ADVICE_CACHE_KEY);
    const map = raw
      ? (JSON.parse(raw) as Record<string, ExerciseHistoryAdvice>)
      : {};
    map[advice.machineId] = advice;

    // Keep cache bounded to the most recently generated entries
    const entries = Object.values(map)
      .sort((a, b) => Date.parse(b.generatedAt) - Date.parse(a.generatedAt))
      .slice(0, MAX_EXERCISE_CACHE_ENTRIES);
    const trimmed: Record<string, ExerciseHistoryAdvice> = {};
    for (const item of entries) {
      trimmed[item.machineId] = item;
    }
    localStorage.setItem(EXERCISE_ADVICE_CACHE_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota errors
  }
}

export async function generateGlobalCoachAnalysis(params: {
  profile: UserProfile;
  machines: Machine[];
  workouts: WorkoutSession[];
  overview: WeeklyCoachOverview;
  apiKey: string;
}): Promise<GlobalCoachAnalysis> {
  const summary = buildGlobalHistorySummary(params);
  if (summary.completedCount === 0) {
    throw new Error('Complete at least one workout before running analysis.');
  }

  const prompt = buildGlobalCoachAnalysisPrompt({
    profile: summary.profile,
    weeklyOverview: summary.weeklyOverview,
    recentWorkouts: summary.recentWorkouts,
    machineTrends: summary.machineTrends,
  });

  const { text, modelUsed } = await callGeminiJsonText({
    prompt,
    apiKey: params.apiKey,
    category: 'workout',
    label: 'Global coach analysis',
    timeoutMs: 14_000,
  });

  const parsed = JSON.parse(text) as Partial<GlobalCoachAnalysis>;
  const analysis: GlobalCoachAnalysis = {
    headline: parsed.headline?.trim() || 'Steady Progress — Stay Consistent',
    summary:
      parsed.summary?.trim() ||
      'Keep logging controlled working sets close to failure while respecting recovery signals.',
    strengths: Array.isArray(parsed.strengths)
      ? parsed.strengths.map(String).filter(Boolean).slice(0, 3)
      : [],
    focusNext: Array.isArray(parsed.focusNext)
      ? parsed.focusNext.map(String).filter(Boolean).slice(0, 3)
      : [],
    injuryWatch:
      parsed.injuryWatch?.trim() ||
      'No major red flags logged — keep joints warmed up and stop on sharp pain.',
    restAndPacingNote:
      parsed.restAndPacingNote?.trim() ||
      'Aim for consistent rest intervals between hard sets.',
    generatedAt: new Date().toISOString(),
    modelUsed,
    dataFingerprint: summary.dataFingerprint,
  };

  saveGlobalAnalysisCache(analysis);
  return analysis;
}

export async function generateExerciseHistoryAdvice(params: {
  machine: Machine;
  workouts: WorkoutSession[];
  profile: UserProfile;
  workoutDay: WorkoutDay;
  apiKey: string;
}): Promise<ExerciseHistoryAdvice | null> {
  const summary = buildExerciseHistorySummary(params);
  if (summary.sessionCount === 0) {
    return null;
  }

  const prompt = buildExerciseHistoryAdvicePrompt({
    machine: summary.machine,
    unit: params.profile.unit,
    workoutDay: params.workoutDay,
    jointSensitivities: params.profile.jointSensitivities,
    historySessions: summary.historySessions,
  });

  const { text, modelUsed } = await callGeminiJsonText({
    prompt,
    apiKey: params.apiKey,
    category: 'workout',
    label: `Exercise advice (${params.machine.name})`,
    timeoutMs: 10_000,
  });

  const parsed = JSON.parse(text) as Partial<ExerciseHistoryAdvice>;
  const actionCue = parsed.actionCue?.trim();
  const advice = parsed.advice?.trim();
  if (!actionCue || !advice) {
    throw new Error('AI returned incomplete exercise advice.');
  }

  const record: ExerciseHistoryAdvice = {
    machineId: params.machine.id,
    actionCue,
    advice,
    generatedAt: new Date().toISOString(),
    modelUsed,
    dataFingerprint: summary.dataFingerprint,
  };

  saveExerciseAdviceCache(record);
  return record;
}

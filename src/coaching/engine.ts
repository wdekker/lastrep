import {
  ARM_MUSCLES,
  type CheckIn,
  type ExerciseLog,
  type JointArea,
  type Machine,
  type MuscleGroup,
  type SetLog,
  type UserProfile,
  type WorkoutDay,
  type WorkoutSession,
} from '../types/models';

export type CoachActionStatus =
  | 'baseline'
  | 'progress'
  | 'build_reps'
  | 'hold'
  | 'caution'
  | 'ramp'
  | 'deload';

export interface WarmupSuggestion {
  weight: number;
  reps: number;
}

export interface MachineCoachRecommendation {
  status: CoachActionStatus;
  targetWeight: number;
  targetMinReps: number;
  targetMaxReps: number;
  targetSets: number;
  headline: string;
  reason: string;
  safetyNote?: string;
  warmups: WarmupSuggestion[];
  lastWeight?: number;
  lastAvgReps?: number;
}

export interface WeeklyCoachOverview {
  thisWeekSessions: number;
  weeklyGoal: number;
  weeklyStreak: number;
  daysSinceLastWorkout: number | null;
  consecutiveTrainingWeeks: number;
  deloadRecommended: boolean;
  deloadReason?: string;
  weeklyArmSets: number;
  armOverloadWarning?: string;
  recentPainAlerts: Array<{
    joint: JointArea;
    level: 'mild' | 'sharp';
    machineName: string;
    date: string;
  }>;
  muscleVolume7d: Partial<Record<MuscleGroup, number>>;
}

export function roundToStep(value: number, step: number): number {
  const safeStep = step > 0 ? step : 2.5;
  if (value <= 0) return 0;
  const rounded = Math.round(value / safeStep) * safeStep;
  return Math.max(0, Number(rounded.toFixed(2)));
}

export function estimateOneRepMax(weight: number, reps: number): number {
  if (weight <= 0 || reps <= 0) return 0;
  if (reps === 1) return weight;
  return Number((weight * (1 + Math.min(reps, 20) / 30)).toFixed(1));
}

export interface SessionTelemetryStats {
  elapsedSeconds: number;
  totalPauseSeconds: number;
  activeDurationSeconds: number;
  isCurrentlyPaused: boolean;
  totalWorkingSets: number;
  totalReps: number;
  totalVolume: number;
  avgRestSeconds: number | null;
}

export function computeSessionStats(
  session: WorkoutSession,
  nowMs: number = Date.now(),
): SessionTelemetryStats {
  const startMs = Date.parse(session.startedAt) || nowMs;
  const endMs = session.completedAt
    ? Date.parse(session.completedAt) || nowMs
    : nowMs;
  const elapsedSeconds = Math.max(0, Math.round((endMs - startMs) / 1000));

  let totalPauseSeconds = 0;
  let isCurrentlyPaused = false;
  for (const p of session.pauses ?? []) {
    if (p.resumedAt) {
      const pStart = Date.parse(p.pausedAt) || 0;
      const pEnd = Date.parse(p.resumedAt) || pStart;
      totalPauseSeconds +=
        p.durationSeconds ?? Math.max(0, Math.round((pEnd - pStart) / 1000));
    } else {
      isCurrentlyPaused = true;
      const pStart = Date.parse(p.pausedAt) || nowMs;
      totalPauseSeconds += Math.max(0, Math.round((endMs - pStart) / 1000));
    }
  }

  const activeDurationSeconds = Math.max(0, elapsedSeconds - totalPauseSeconds);

  let totalWorkingSets = 0;
  let totalReps = 0;
  let totalVolume = 0;
  const restSamples: number[] = [];

  for (const ex of session.exercises) {
    for (const s of ex.sets) {
      if (!s.isWarmup) {
        totalWorkingSets += 1;
        totalReps += s.reps;
        totalVolume += s.weight * s.reps;
      }
      if (
        typeof s.actualRestSeconds === 'number' &&
        s.actualRestSeconds > 0 &&
        s.actualRestSeconds < 1800
      ) {
        restSamples.push(s.actualRestSeconds);
      }
    }
  }

  const avgRestSeconds =
    restSamples.length > 0
      ? Math.round(
          restSamples.reduce((sum, v) => sum + v, 0) / restSamples.length,
        )
      : null;

  return {
    elapsedSeconds,
    totalPauseSeconds,
    activeDurationSeconds,
    isCurrentlyPaused,
    totalWorkingSets,
    totalReps,
    totalVolume: Math.round(totalVolume),
    avgRestSeconds,
  };
}

export function getWarmupSets(
  workingWeight: number,
  weightStep: number,
): WarmupSuggestion[] {
  const step = weightStep > 0 ? weightStep : 2.5;
  if (workingWeight < step * 4) return [];

  const first = roundToStep(workingWeight * 0.5, step);
  const second = roundToStep(workingWeight * 0.75, step);
  const sets: WarmupSuggestion[] = [];

  if (first > 0 && first < workingWeight) {
    sets.push({ weight: first, reps: 10 });
  }
  if (second > first && second < workingWeight) {
    sets.push({ weight: second, reps: 5 });
  }
  return sets;
}

function getWorkingSets(log: ExerciseLog): SetLog[] {
  return log.sets.filter((s) => !s.isWarmup);
}

function isArmMachine(machine: Machine): boolean {
  return machine.muscleGroups.some((m) => ARM_MUSCLES.includes(m));
}

function isPrimaryArmIsolation(machine: Machine): boolean {
  return (
    machine.muscleGroups.length > 0 &&
    machine.muscleGroups.every((m) => ARM_MUSCLES.includes(m))
  );
}

function daysBetween(olderIso: string, newerDate: Date): number {
  const diffMs = newerDate.getTime() - new Date(olderIso).getTime();
  return Math.max(0, Math.floor(diffMs / (1000 * 60 * 60 * 24)));
}

/**
 * Returns ISO week key (YYYY-Www) using Monday as the start of the week.
 */
export function getIsoWeekKey(dateInput: Date | string): string {
  const d = typeof dateInput === 'string' ? new Date(dateInput) : new Date(dateInput.getTime());
  const utc = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dayNum = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((utc.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${utc.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

export function getStartOfIsoWeek(date: Date): Date {
  const d = new Date(date);
  const day = d.getDay() || 7;
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - (day - 1));
  return d;
}

interface MachineHistoryEntry {
  session: WorkoutSession;
  exercise: ExerciseLog;
  workingSets: SetLog[];
}

function getMachineHistory(
  machineId: string,
  workouts: WorkoutSession[],
): MachineHistoryEntry[] {
  const completed = workouts
    .filter((w) => Boolean(w.completedAt) && !w.deletedAt)
    .sort(
      (a, b) =>
        new Date(b.completedAt!).getTime() - new Date(a.completedAt!).getTime(),
    );

  const entries: MachineHistoryEntry[] = [];
  for (const session of completed) {
    const exercise = session.exercises.find((e) => e.machineId === machineId);
    if (!exercise) continue;
    const workingSets = getWorkingSets(exercise);
    if (workingSets.length === 0) continue;
    entries.push({ session, exercise, workingSets });
  }
  return entries;
}

function countRecentArmSets(
  workouts: WorkoutSession[],
  machinesById: Map<string, Machine>,
  now: Date,
): { weeklyArmSets: number; recentElbowPain: boolean; lastSessionHitArms: boolean } {
  const completed = workouts
    .filter((w) => Boolean(w.completedAt) && !w.deletedAt)
    .sort(
      (a, b) =>
        new Date(b.completedAt!).getTime() - new Date(a.completedAt!).getTime(),
    );

  let weeklyArmSets = 0;
  let recentElbowPain = false;

  for (const session of completed) {
    const ageDays = daysBetween(session.completedAt!, now);
    if (ageDays > 7) break;

    for (const ex of session.exercises) {
      const m = machinesById.get(ex.machineId);
      const working = getWorkingSets(ex);
      if (m && isArmMachine(m)) {
        // Direct arm isolation counts as 1.0 set; compound upper moves with biceps/triceps count as 0.5 set
        const factor = isPrimaryArmIsolation(m) ? 1 : 0.5;
        weeklyArmSets += working.length * factor;
      }
      if (
        working.some(
          (s) =>
            s.painLevel !== 'none' &&
            (s.painJoint === 'elbow' || s.painJoint === 'wrist'),
        )
      ) {
        recentElbowPain = true;
      }
    }
  }

  let lastSessionHitArms = false;
  const latest = completed[0];
  if (latest && daysBetween(latest.completedAt!, now) <= 3) {
    lastSessionHitArms = latest.exercises.some((ex) => {
      const m = machinesById.get(ex.machineId);
      return m ? isPrimaryArmIsolation(m) && getWorkingSets(ex).length > 0 : false;
    });
  }

  return {
    weeklyArmSets: Math.round(weeklyArmSets * 10) / 10,
    recentElbowPain,
    lastSessionHitArms,
  };
}

export interface RecommendMachineParams {
  machine: Machine;
  workouts: WorkoutSession[];
  machines: Machine[];
  workoutDay: WorkoutDay;
  isDeload?: boolean;
  profile: UserProfile;
  now?: Date;
}

export function getMachineRecommendation({
  machine,
  workouts,
  machines,
  workoutDay,
  isDeload = false,
  profile,
  now = new Date(),
}: RecommendMachineParams): MachineCoachRecommendation {
  const step = machine.weightStep > 0 ? machine.weightStep : 2.5;
  const unit = profile.unit;
  const history = getMachineHistory(machine.id, workouts);
  const machinesById = new Map(machines.map((m) => [m.id, m]));
  const armStatus = countRecentArmSets(workouts, machinesById, now);

  // Baseline for brand-new machine with no history
  if (history.length === 0) {
    const baseWeight = roundToStep(machine.defaultWeight ?? 20, step);
    const armNote =
      workoutDay === 'lower' && isPrimaryArmIsolation(machine)
        ? 'Lower-day arm cap: keep reps smooth and joint-friendly (2–3 sets).'
        : undefined;
    return {
      status: 'baseline',
      targetWeight: baseWeight,
      targetMinReps: machine.minReps,
      targetMaxReps: machine.maxReps,
      targetSets:
        workoutDay === 'lower' && isPrimaryArmIsolation(machine)
          ? Math.min(machine.targetSets, 2)
          : machine.targetSets,
      headline: `Start light at ${baseWeight} ${unit}`,
      reason: `First logged session on this machine — pick a controlled weight where ${machine.minReps}–${machine.maxReps} reps feel Solid.`,
      safetyNote: armNote,
      warmups: getWarmupSets(baseWeight, step),
    };
  }

  const last = history[0];
  const prev = history[1];
  const lastWorking = last.workingSets;
  const lastWeight = Math.max(...lastWorking.map((s) => s.weight));
  const lastAvgReps = Math.round(
    lastWorking.reduce((sum, s) => sum + s.reps, 0) / lastWorking.length,
  );
  const daysSinceMachine = daysBetween(last.session.completedAt!, now);

  const hadSharpPain = lastWorking.some((s) => s.painLevel === 'sharp');
  const hadMildPain = lastWorking.some((s) => s.painLevel === 'mild');
  const painJoint = lastWorking.find((s) => s.painLevel !== 'none')?.painJoint;

  // 1. Deload Session override
  if (isDeload) {
    const deloadWeight = roundToStep(lastWeight * 0.8, step);
    return {
      status: 'deload',
      targetWeight: deloadWeight,
      targetMinReps: machine.minReps,
      targetMaxReps: machine.maxReps,
      targetSets: Math.max(2, machine.targetSets - 1),
      headline: `Deload at ${deloadWeight} ${unit}`,
      reason:
        'Recovery week: ~80% weight and reduced sets to let tendons and joints catch up.',
      warmups: getWarmupSets(deloadWeight, step),
      lastWeight,
      lastAvgReps,
    };
  }

  // 2. Sharp Pain recovery protocol (highest safety priority)
  if (hadSharpPain) {
    const reduced = roundToStep(lastWeight * 0.85, step);
    const jointLabel = painJoint ? painJoint.replace('_', ' ') : 'joint';
    return {
      status: 'caution',
      targetWeight: reduced,
      targetMinReps: machine.minReps,
      targetMaxReps: machine.maxReps,
      targetSets: Math.min(2, machine.targetSets),
      headline: `Careful recovery: ${reduced} ${unit}`,
      reason: `Sharp ${jointLabel} pain was logged last time → dropped ~15% for gentle test sets.`,
      safetyNote:
        'Stop immediately if discomfort returns and swap to a pain-free movement.',
      warmups: getWarmupSets(reduced, step),
      lastWeight,
      lastAvgReps,
    };
  }

  // 3. Return-after-break ramp (>14 days on this machine or >10 days overall)
  const completedAll = workouts
    .filter((w) => Boolean(w.completedAt) && !w.deletedAt)
    .sort(
      (a, b) =>
        new Date(b.completedAt!).getTime() - new Date(a.completedAt!).getTime(),
    );
  const daysSinceAnyWorkout = completedAll[0]
    ? daysBetween(completedAll[0].completedAt!, now)
    : 0;

  if (daysSinceAnyWorkout > 10 || daysSinceMachine > 14) {
    const gap = Math.max(daysSinceAnyWorkout, daysSinceMachine);
    const factor = gap > 21 ? 0.85 : 0.9;
    const rampWeight = roundToStep(lastWeight * factor, step);
    return {
      status: 'ramp',
      targetWeight: rampWeight,
      targetMinReps: machine.minReps,
      targetMaxReps: machine.maxReps,
      targetSets: Math.max(2, machine.targetSets - 1),
      headline: `Ease back in at ${rampWeight} ${unit}`,
      reason: `${gap} days since last session → ~${Math.round((1 - factor) * 100)}% re-entry ramp to protect joints and prevent severe soreness.`,
      warmups: getWarmupSets(rampWeight, step),
      lastWeight,
      lastAvgReps,
    };
  }

  // 4. Arm / Elbow overlap protection for Lower-day arms or high weekly arm volume
  if (
    isPrimaryArmIsolation(machine) &&
    (armStatus.recentElbowPain ||
      (workoutDay === 'lower' &&
        (armStatus.weeklyArmSets >= 10 || armStatus.lastSessionHitArms)))
  ) {
    const elbowSensitive =
      armStatus.recentElbowPain ||
      profile.jointSensitivities.includes('elbow') ||
      profile.jointSensitivities.includes('wrist');
    const safeWeight = elbowSensitive
      ? roundToStep(lastWeight * 0.9, step)
      : lastWeight;

    return {
      status: elbowSensitive ? 'caution' : 'hold',
      targetWeight: safeWeight,
      targetMinReps: Math.max(12, machine.minReps),
      targetMaxReps: Math.max(15, machine.maxReps),
      targetSets: 2,
      headline: elbowSensitive
        ? `Tendon-safe pump: ${safeWeight} ${unit}`
        : `Lower-day arm cap: ${safeWeight} ${unit}`,
      reason: armStatus.recentElbowPain
        ? 'Recent elbow/wrist discomfort detected → keeping arms light (2 sets, higher reps) or skip direct arms today.'
        : `Arms already have ${armStatus.weeklyArmSets} weekly sets across Upper/Lower → cap at 2 smooth pump sets to protect elbow tendons.`,
      safetyNote:
        'Training arms on both Upper and Lower days builds volume fast — prioritize clean control over heavy weight.',
      warmups: getWarmupSets(safeWeight, step),
      lastWeight,
      lastAvgReps,
    };
  }

  // 5. Mild tightness protocol — hold weight steady until clean pain-free session
  if (hadMildPain) {
    const jointLabel = painJoint ? painJoint.replace('_', ' ') : 'joint';
    return {
      status: 'hold',
      targetWeight: lastWeight,
      targetMinReps: machine.minReps,
      targetMaxReps: machine.maxReps,
      targetSets: machine.targetSets,
      headline: `Hold steady at ${lastWeight} ${unit}`,
      reason: `Mild ${jointLabel} tightness logged last session → holding weight flat until you complete a clean pain-free day.`,
      safetyNote: 'Warm up thoroughly and stop the set if tightness sharpens.',
      warmups: getWarmupSets(lastWeight, step),
      lastWeight,
      lastAvgReps,
    };
  }

  // 6. Standard Slow Double Progression
  const allHitMax =
    lastWorking.length >= machine.targetSets &&
    lastWorking.every((s) => s.reps >= machine.maxReps);
  const anyNearLimit = lastWorking.some((s) => s.effort === 'near_limit');
  const allCleanEffort = !anyNearLimit;

  if (allHitMax && allCleanEffort) {
    // No-ego jump cap: if a single machine increment is >10% of current load,
    // ask for +2 extra buffer reps before jumping up (unless already achieved).
    const jumpRatio = lastWeight > 0 ? step / lastWeight : 0;
    const allHitBuffer = lastWorking.every(
      (s) => s.reps >= machine.maxReps + 2,
    );

    if (jumpRatio > 0.1 && !allHitBuffer && lastWeight > 0) {
      return {
        status: 'build_reps',
        targetWeight: lastWeight,
        targetMinReps: machine.maxReps,
        targetMaxReps: machine.maxReps + 2,
        targetSets: machine.targetSets,
        headline: `Build buffer reps at ${lastWeight} ${unit}`,
        reason: `+${step} ${unit} is a >10% jump on this machine → hit ${machine.maxReps + 2} clean reps first for a smooth, joint-safe step up.`,
        warmups: getWarmupSets(lastWeight, step),
        lastWeight,
        lastAvgReps,
      };
    }

    const nextWeight = roundToStep(lastWeight + step, step);
    return {
      status: 'progress',
      targetWeight: nextWeight,
      targetMinReps: machine.minReps,
      targetMaxReps: Math.min(machine.maxReps, machine.minReps + 2),
      targetSets: machine.targetSets,
      headline: `Level up to ${nextWeight} ${unit} (+${step})`,
      reason: `Hit ${machine.targetSets}×${machine.maxReps} cleanly last time → bump +${step} ${unit} and aim for ${machine.minReps}–${Math.min(machine.maxReps, machine.minReps + 2)} controlled reps.`,
      warmups: getWarmupSets(nextWeight, step),
      lastWeight,
      lastAvgReps,
    };
  }

  // 7. Check for 2 consecutive struggling sessions (missed minReps or near-limit grind)
  const struggledLast =
    lastWorking.some((s) => s.reps < machine.minReps) ||
    lastWorking.filter((s) => s.effort === 'near_limit').length >=
      Math.ceil(lastWorking.length * 0.67);
  const struggledPrev =
    prev &&
    (prev.workingSets.some((s) => s.reps < machine.minReps) ||
      prev.workingSets.filter((s) => s.effort === 'near_limit').length >=
        Math.ceil(prev.workingSets.length * 0.67));

  if (struggledLast && struggledPrev && lastWeight > step) {
    const trimmed = roundToStep(lastWeight - step, step);
    return {
      status: 'caution',
      targetWeight: trimmed,
      targetMinReps: machine.minReps,
      targetMaxReps: machine.maxReps,
      targetSets: machine.targetSets,
      headline: `Reset slightly to ${trimmed} ${unit}`,
      reason: `Last 2 sessions felt close to limit or short of ${machine.minReps} reps → step back ${step} ${unit} to rebuild crisp form.`,
      warmups: getWarmupSets(trimmed, step),
      lastWeight,
      lastAvgReps,
    };
  }

  // 8. Default: Build reps within band
  const nextRepTarget = Math.min(machine.maxReps, Math.max(machine.minReps, lastAvgReps + 1));
  return {
    status: 'build_reps',
    targetWeight: lastWeight,
    targetMinReps: Math.max(machine.minReps, lastAvgReps),
    targetMaxReps: machine.maxReps,
    targetSets: machine.targetSets,
    headline: `Stay at ${lastWeight} ${unit} → aim for ${nextRepTarget} reps`,
    reason: anyNearLimit
      ? `Last session had Near Limit sets → keep ${lastWeight} ${unit} until all ${machine.targetSets} sets feel Solid.`
      : `Averaged ${lastAvgReps} reps last time → build toward ${machine.targetSets}×${machine.maxReps} cleanly before adding weight.`,
    warmups: getWarmupSets(lastWeight, step),
    lastWeight,
    lastAvgReps,
  };
}

export function getWeeklyCoachOverview({
  workouts,
  checkIns,
  machines,
  profile,
  now = new Date(),
}: {
  workouts: WorkoutSession[];
  checkIns: CheckIn[];
  machines: Machine[];
  profile: UserProfile;
  now?: Date;
}): WeeklyCoachOverview {
  const completed = workouts
    .filter((w) => Boolean(w.completedAt) && !w.deletedAt)
    .sort(
      (a, b) =>
        new Date(b.completedAt!).getTime() - new Date(a.completedAt!).getTime(),
    );

  const currentWeekKey = getIsoWeekKey(now);

  // Deduplicate visit dates per week from both checkIns and completed workouts
  const visitsByWeek = new Map<string, Set<string>>();
  const recordVisit = (iso: string) => {
    const wk = getIsoWeekKey(iso);
    const dayKey = new Date(iso).toISOString().slice(0, 10);
    if (!visitsByWeek.has(wk)) visitsByWeek.set(wk, new Set());
    visitsByWeek.get(wk)!.add(dayKey);
  };

  for (const c of checkIns) {
    if (!c.deletedAt) recordVisit(c.checkedInAt);
  }
  for (const w of completed) recordVisit(w.completedAt!);

  const thisWeekSessions = visitsByWeek.get(currentWeekKey)?.size ?? 0;

  // Weekly goal streak: count consecutive completed weeks hitting weeklyGoal (+ current week if already met)
  let weeklyStreak = 0;
  const startOfCurrentWeek = getStartOfIsoWeek(now);
  const currentWeekMet = thisWeekSessions >= profile.weeklyGoal;
  if (currentWeekMet) weeklyStreak += 1;

  for (let offset = 1; offset <= 52; offset++) {
    const checkDate = new Date(startOfCurrentWeek);
    checkDate.setDate(checkDate.getDate() - offset * 7);
    const key = getIsoWeekKey(checkDate);
    const count = visitsByWeek.get(key)?.size ?? 0;
    if (count >= profile.weeklyGoal) {
      weeklyStreak += 1;
    } else {
      break;
    }
  }

  // Consecutive hard training weeks without a deload
  let consecutiveTrainingWeeks = 0;
  const workoutsByWeek = new Map<string, WorkoutSession[]>();
  for (const w of completed) {
    const wk = getIsoWeekKey(w.completedAt!);
    const arr = workoutsByWeek.get(wk) ?? [];
    arr.push(w);
    workoutsByWeek.set(wk, arr);
  }

  for (let offset = 0; offset <= 16; offset++) {
    const checkDate = new Date(startOfCurrentWeek);
    checkDate.setDate(checkDate.getDate() - offset * 7);
    const key = getIsoWeekKey(checkDate);
    const wkSessions = workoutsByWeek.get(key) ?? [];
    if (offset === 0 && wkSessions.length === 0) continue;
    if (wkSessions.some((s) => s.isDeload)) break;
    if (wkSessions.length >= 2) {
      consecutiveTrainingWeeks += 1;
    } else {
      break;
    }
  }

  // Fatigue check over last 2 completed sessions
  const lastTwo = completed.slice(0, 2);
  let highFatigueExercises = 0;
  for (const s of lastTwo) {
    for (const ex of s.exercises) {
      const working = getWorkingSets(ex);
      if (
        working.some(
          (set) => set.effort === 'near_limit' || set.painLevel !== 'none',
        )
      ) {
        highFatigueExercises += 1;
      }
    }
  }

  let deloadRecommended = false;
  let deloadReason: string | undefined;
  if (consecutiveTrainingWeeks >= 5) {
    deloadRecommended = true;
    deloadReason = `${consecutiveTrainingWeeks} solid weeks in a row without a recovery week — a light ~80% deload week protects joints and locks in gains.`;
  } else if (lastTwo.length === 2 && highFatigueExercises >= 4) {
    deloadRecommended = true;
    deloadReason =
      'Multiple Near Limit or tight sets across your last 2 workouts — consider a lighter recovery session.';
  }

  // 7-day muscle group volume & pain alerts
  const machinesById = new Map(machines.map((m) => [m.id, m]));
  const muscleVolume7d: Partial<Record<MuscleGroup, number>> = {};
  const recentPainAlerts: WeeklyCoachOverview['recentPainAlerts'] = [];

  for (const s of completed) {
    const ageDays = daysBetween(s.completedAt!, now);
    if (ageDays > 14) break;

    for (const ex of s.exercises) {
      const machine = machinesById.get(ex.machineId);
      const working = getWorkingSets(ex);

      if (ageDays <= 7 && machine) {
        for (const mg of machine.muscleGroups) {
          muscleVolume7d[mg] = (muscleVolume7d[mg] ?? 0) + working.length;
        }
      }

      for (const set of working) {
        if (set.painLevel !== 'none') {
          recentPainAlerts.push({
            joint: set.painJoint ?? 'elbow',
            level: set.painLevel,
            machineName: ex.machineNameSnapshot,
            date: s.completedAt!,
          });
          break;
        }
      }
    }
  }

  const armStatus = countRecentArmSets(workouts, machinesById, now);
  let armOverloadWarning: string | undefined;
  if (armStatus.recentElbowPain) {
    armOverloadWarning =
      'Elbow/wrist discomfort logged recently — LastRep is automatically keeping arm isolation lighter.';
  } else if (armStatus.weeklyArmSets >= 12) {
    armOverloadWarning = `High weekly arm load (${armStatus.weeklyArmSets} weighted sets across Upper & Lower) — keep Lower-day arm sets light to protect elbow tendons.`;
  }

  const daysSinceLastWorkout = completed[0]
    ? daysBetween(completed[0].completedAt!, now)
    : null;

  return {
    thisWeekSessions,
    weeklyGoal: profile.weeklyGoal,
    weeklyStreak,
    daysSinceLastWorkout,
    consecutiveTrainingWeeks,
    deloadRecommended,
    deloadReason,
    weeklyArmSets: armStatus.weeklyArmSets,
    armOverloadWarning,
    recentPainAlerts: recentPainAlerts.slice(0, 5),
    muscleVolume7d,
  };
}

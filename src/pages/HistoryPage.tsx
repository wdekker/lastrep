import { useMemo, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Dumbbell,
  Flame,
  KeyRound,
  Loader2,
  Pause,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Timer,
  Trophy,
} from 'lucide-react';
import type {
  CheckIn,
  Machine,
  UserProfile,
  WorkoutSession,
} from '../types/models';
import {
  computeSessionStats,
  estimateOneRepMax,
  type WeeklyCoachOverview,
} from '../coaching/engine';
import { trackEvent } from '../services/analytics';
import { getStoredGeminiApiKey } from '../services/geminiVision';
import {
  buildExerciseHistorySummary,
  buildGlobalHistorySummary,
  generateExerciseHistoryAdvice,
  generateGlobalCoachAnalysis,
  getCachedExerciseAdvice,
  getCachedGlobalAnalysis,
  type ExerciseHistoryAdvice,
  type GlobalCoachAnalysis,
} from '../services/coachAnalysis';
import { ProgressChart } from '../components/ProgressChart';

interface HistoryPageProps {
  profile: UserProfile;
  machines: Machine[];
  workouts: WorkoutSession[];
  checkIns: CheckIn[];
  overview: WeeklyCoachOverview;
  onOpenSettings: () => void;
}

function formatDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${String(s).padStart(2, '0')}s`;
  return `${s}s`;
}

export function HistoryPage({
  profile,
  machines,
  workouts,
  checkIns,
  overview,
  onOpenSettings,
}: HistoryPageProps) {
  const completedWorkouts = useMemo(
    () =>
      workouts
        .filter((w) => Boolean(w.completedAt))
        .sort(
          (a, b) =>
            new Date(b.completedAt!).getTime() -
            new Date(a.completedAt!).getTime(),
        ),
    [workouts],
  );

  const discoveredMachines = useMemo(
    () =>
      machines
        .filter((m) => !m.archived)
        .sort((a, b) => a.name.localeCompare(b.name)),
    [machines],
  );

  const [selectedMachineId, setSelectedMachineId] = useState<string>(
    discoveredMachines[0]?.id ?? '',
  );
  const [metric, setMetric] = useState<'weight' | 'e1rm'>('weight');
  const [expandedWorkoutId, setExpandedWorkoutId] = useState<string | null>(
    completedWorkouts[0]?.id ?? null,
  );
  const [globalAnalysis, setGlobalAnalysis] =
    useState<GlobalCoachAnalysis | null>(() => getCachedGlobalAnalysis());
  const [analyzingGlobal, setAnalyzingGlobal] = useState(false);
  const [globalAnalysisError, setGlobalAnalysisError] = useState('');

  const [machineAdviceMap, setMachineAdviceMap] = useState<
    Record<string, ExerciseHistoryAdvice>
  >({});
  const [loadingMachineAdvice, setLoadingMachineAdvice] = useState(false);
  const [machineAdviceError, setMachineAdviceError] = useState('');

  const apiKey = getStoredGeminiApiKey();
  const hasGeminiKey = Boolean(apiKey);

  const currentGlobalFingerprint = useMemo(
    () =>
      buildGlobalHistorySummary({ profile, machines, workouts, overview })
        .dataFingerprint,
    [profile, machines, workouts, overview],
  );
  const globalAnalysisStale = Boolean(
    globalAnalysis && globalAnalysis.dataFingerprint !== currentGlobalFingerprint,
  );

  const effectiveMachineId = discoveredMachines.some(
    (m) => m.id === selectedMachineId,
  )
    ? selectedMachineId
    : discoveredMachines[0]?.id ?? '';

  const machineSeries = useMemo(() => {
    if (!effectiveMachineId) return [];
    const chronological = [...completedWorkouts].reverse();
    const pts: Array<{ label: string; value: number }> = [];

    for (const w of chronological) {
      const ex = w.exercises.find((e) => e.machineId === effectiveMachineId);
      if (!ex) continue;
      const working = ex.sets.filter((s) => !s.isWarmup);
      if (working.length === 0) continue;

      const bestSet = working.reduce((best, cur) =>
        estimateOneRepMax(cur.weight, cur.reps) >
        estimateOneRepMax(best.weight, best.reps)
          ? cur
          : best,
      );
      const val =
        metric === 'weight'
          ? Math.max(...working.map((s) => s.weight))
          : estimateOneRepMax(bestSet.weight, bestSet.reps);

      pts.push({
        label: new Date(w.completedAt!).toLocaleDateString(undefined, {
          month: 'short',
          day: 'numeric',
        }),
        value: val,
      });
    }
    return pts;
  }, [completedWorkouts, effectiveMachineId, metric]);

  const selectedMachine = useMemo(
    () => discoveredMachines.find((m) => m.id === effectiveMachineId),
    [discoveredMachines, effectiveMachineId],
  );
  const selectedMachineSummary = useMemo(() => {
    if (!selectedMachine) return null;
    return buildExerciseHistorySummary({
      machine: selectedMachine,
      workouts,
      profile,
      workoutDay:
        selectedMachine.workoutDay === 'lower' ? 'lower' : 'upper',
    });
  }, [selectedMachine, workouts, profile]);

  const selectedMachineAdvice = useMemo(() => {
    if (!selectedMachine || !selectedMachineSummary) return null;
    return (
      machineAdviceMap[selectedMachine.id] ??
      getCachedExerciseAdvice(
        selectedMachine.id,
        selectedMachineSummary.dataFingerprint,
      )
    );
  }, [selectedMachine, selectedMachineSummary, machineAdviceMap]);

  const handleAnalyzeGlobal = async () => {
    if (!hasGeminiKey) {
      onOpenSettings();
      return;
    }
    setAnalyzingGlobal(true);
    setGlobalAnalysisError('');
    try {
      const result = await generateGlobalCoachAnalysis({
        profile,
        machines,
        workouts,
        overview,
        apiKey,
      });
      setGlobalAnalysis(result);
      trackEvent('global-analysis');
    } catch (err) {
      setGlobalAnalysisError(
        err instanceof Error ? err.message : 'Could not analyze history.',
      );
    } finally {
      setAnalyzingGlobal(false);
    }
  };

  const handleFetchMachineAdvice = async () => {
    if (!selectedMachine) return;
    if (!hasGeminiKey) {
      onOpenSettings();
      return;
    }
    setLoadingMachineAdvice(true);
    setMachineAdviceError('');
    try {
      const advice = await generateExerciseHistoryAdvice({
        machine: selectedMachine,
        workouts,
        profile,
        workoutDay:
          selectedMachine.workoutDay === 'lower' ? 'lower' : 'upper',
        apiKey,
      });
      if (advice) {
        trackEvent('exercise-advice');
        setMachineAdviceMap((prev) => ({
          ...prev,
          [selectedMachine.id]: advice,
        }));
      }
    } catch (err) {
      setMachineAdviceError(
        err instanceof Error ? err.message : 'Could not load machine advice.',
      );
    } finally {
      setLoadingMachineAdvice(false);
    }
  };

  // Last 28 days activity heatmap
  const last28Days = useMemo(() => {
    const activeDates = new Set<string>();
    for (const c of checkIns) {
      activeDates.add(new Date(c.checkedInAt).toISOString().slice(0, 10));
    }
    for (const w of completedWorkouts) {
      activeDates.add(new Date(w.completedAt!).toISOString().slice(0, 10));
    }
    const days: Array<{
      key: string;
      label: string;
      active: boolean;
      isToday: boolean;
    }> = [];
    const today = new Date();
    for (let i = 27; i >= 0; i--) {
      const d = new Date(today);
      d.setDate(today.getDate() - i);
      const key = d.toISOString().slice(0, 10);
      days.push({
        key,
        label: String(d.getDate()),
        active: activeDates.has(key),
        isToday: i === 0,
      });
    }
    return days;
  }, [checkIns, completedWorkouts]);

  return (
    <div className="space-y-4 px-4 pb-28 pt-safe">
      <header className="pt-4">
        <h1 className="text-xl font-extrabold text-fg">History &amp; Progress</h1>
        <p className="text-xs text-muted">
          Sessions, timing, pauses, rest intervals &amp; machine trends
        </p>
      </header>

      {/* Key Metrics */}
      <div className="grid grid-cols-3 gap-2.5">
        <div className="rounded-2xl border border-border bg-surface p-3">
          <Trophy className="mb-1 h-4 w-4 text-accent" />
          <div className="text-xl font-extrabold text-fg">
            {completedWorkouts.length}
          </div>
          <div className="text-[11px] text-muted">
            {completedWorkouts.length === 1 ? 'Session' : 'Sessions'}
          </div>
        </div>
        <div className="rounded-2xl border border-border bg-surface p-3">
          <Flame className="mb-1 h-4 w-4 text-warn" />
          <div className="text-xl font-extrabold text-fg">
            {overview.weeklyStreak} wk
          </div>
          <div className="text-[11px] text-muted">Goal Streak</div>
        </div>
        <div className="rounded-2xl border border-border bg-surface p-3">
          <Dumbbell className="mb-1 h-4 w-4 text-success" />
          <div className="text-xl font-extrabold text-fg">
            {discoveredMachines.length}
          </div>
          <div className="text-[11px] text-muted">
            {discoveredMachines.length === 1 ? 'Machine' : 'Machines'}
          </div>
        </div>
      </div>

      {/* AI Coach Analysis (Global Historical Data) */}
      <section className="space-y-3 rounded-3xl border border-accent/35 bg-gradient-to-b from-accent/10 via-surface to-surface p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-accent" />
            <h2 className="text-sm font-bold text-fg">AI Coach Analysis</h2>
          </div>
          {globalAnalysis && hasGeminiKey && completedWorkouts.length > 0 && (
            <button
              type="button"
              onClick={handleAnalyzeGlobal}
              disabled={analyzingGlobal}
              className="inline-flex items-center gap-1 rounded-xl border border-border bg-surface-2 px-2.5 py-1 text-[11px] font-bold text-fg disabled:opacity-60"
            >
              <RefreshCw
                className={`h-3 w-3 text-accent ${
                  analyzingGlobal ? 'animate-spin' : ''
                }`}
              />
              {analyzingGlobal ? 'Analyzing…' : 'Refresh'}
            </button>
          )}
        </div>

        {completedWorkouts.length === 0 ? (
          <p className="text-xs text-muted">
            Complete your first workout to unlock AI coaching analysis based on
            your weights, reps, rest pacing, and recovery.
          </p>
        ) : !hasGeminiKey ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-warn/40 bg-warn/10 p-3 text-xs">
            <span className="text-fg/90">
              Add a verified Gemini API key to get personalized coaching advice.
            </span>
            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex items-center gap-1 rounded-xl bg-accent px-3 py-1.5 text-[11px] font-bold text-accent-fg"
            >
              <KeyRound className="h-3.5 w-3.5" />
              Settings
            </button>
          </div>
        ) : (
          <>
            {globalAnalysisStale && globalAnalysis && (
              <div className="rounded-xl border border-warn/30 bg-warn/10 px-3 py-1.5 text-[11px] text-warn">
                New workout data logged since last analysis — tap{' '}
                <strong>Refresh</strong> for updated advice.
              </div>
            )}

            {globalAnalysis ? (
              <div className="space-y-3 text-xs">
                <div>
                  <h3 className="text-base font-extrabold text-fg">
                    {globalAnalysis.headline}
                  </h3>
                  <p className="mt-1 text-fg/85">{globalAnalysis.summary}</p>
                </div>

                {globalAnalysis.strengths.length > 0 && (
                  <div className="space-y-1 rounded-2xl border border-success/30 bg-success/10 p-3">
                    <div className="flex items-center gap-1.5 font-bold text-success">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      What&apos;s Working
                    </div>
                    <ul className="list-disc space-y-0.5 pl-4 text-fg/90">
                      {globalAnalysis.strengths.map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {globalAnalysis.focusNext.length > 0 && (
                  <div className="space-y-1 rounded-2xl border border-accent/30 bg-accent/10 p-3">
                    <div className="font-bold text-accent">Focus Next</div>
                    <ul className="list-disc space-y-0.5 pl-4 text-fg/90">
                      {globalAnalysis.focusNext.map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div className="rounded-2xl border border-border bg-surface-2/60 p-2.5">
                    <div className="mb-0.5 flex items-center gap-1 font-bold text-warn">
                      <ShieldCheck className="h-3.5 w-3.5" />
                      Injury &amp; Recovery Watch
                    </div>
                    <p className="text-[11px] text-fg/85">
                      {globalAnalysis.injuryWatch}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-border bg-surface-2/60 p-2.5">
                    <div className="mb-0.5 flex items-center gap-1 font-bold text-accent">
                      <Timer className="h-3.5 w-3.5" />
                      Rest &amp; Pacing
                    </div>
                    <p className="text-[11px] text-fg/85">
                      {globalAnalysis.restAndPacingNote}
                    </p>
                  </div>
                </div>

                <div className="text-[10px] text-muted">
                  Generated by {globalAnalysis.modelUsed} ·{' '}
                  {new Date(globalAnalysis.generatedAt).toLocaleString([], {
                    month: 'short',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </div>
              </div>
            ) : (
              <div className="space-y-2.5">
                <p className="text-xs text-muted">
                  Get a concise strength, recovery, and pacing review based on
                  your logged sessions, rest intervals, and progression trends.
                </p>
                <button
                  type="button"
                  onClick={handleAnalyzeGlobal}
                  disabled={analyzingGlobal}
                  className="flex h-11 w-full items-center justify-center gap-2 rounded-2xl bg-accent text-xs font-extrabold text-accent-fg shadow-md active:scale-[0.98] disabled:opacity-60"
                >
                  {analyzingGlobal ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Analyzing your history…
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-4 w-4" />
                      Analyze My History
                    </>
                  )}
                </button>
              </div>
            )}

            {globalAnalysisError && (
              <p className="rounded-xl bg-danger/15 px-3 py-2 text-xs text-danger">
                {globalAnalysisError}
              </p>
            )}
          </>
        )}
      </section>

      {/* Discovered Machine Progression */}
      {discoveredMachines.length > 0 && (
        <section className="space-y-3 rounded-3xl border border-border bg-surface p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-fg">Machine Progress</h2>
            <div className="flex rounded-xl border border-border bg-surface-2 p-0.5 text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => setMetric('weight')}
                className={`rounded-lg px-2 py-1 ${
                  metric === 'weight'
                    ? 'bg-accent text-accent-fg'
                    : 'text-muted'
                }`}
              >
                Weight
              </button>
              <button
                type="button"
                onClick={() => setMetric('e1rm')}
                className={`rounded-lg px-2 py-1 ${
                  metric === 'e1rm'
                    ? 'bg-accent text-accent-fg'
                    : 'text-muted'
                }`}
              >
                Est. 1RM
              </button>
            </div>
          </div>

          <select
            value={effectiveMachineId}
            onChange={(e) => setSelectedMachineId(e.target.value)}
            className="w-full rounded-xl border border-border bg-surface-2 px-3 py-2.5 text-sm font-semibold text-fg focus:border-accent focus:outline-none"
          >
            {discoveredMachines.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>

          <ProgressChart points={machineSeries} unit={profile.unit} />

          {/* Compact AI Machine Advice */}
          {selectedMachine &&
            selectedMachineSummary &&
            selectedMachineSummary.sessionCount > 0 && (
              <div className="space-y-2 rounded-2xl border border-accent/30 bg-accent/10 p-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-bold text-accent">
                    <Sparkles className="h-3.5 w-3.5" />
                    AI Advice · {selectedMachine.name}
                  </span>
                  {hasGeminiKey && (
                    <button
                      type="button"
                      disabled={loadingMachineAdvice}
                      onClick={handleFetchMachineAdvice}
                      className="rounded-lg bg-surface/80 px-2 py-1 text-[10px] font-bold text-fg disabled:opacity-60"
                    >
                      {loadingMachineAdvice
                        ? 'Loading…'
                        : selectedMachineAdvice
                          ? 'Refresh'
                          : 'Get AI Advice'}
                    </button>
                  )}
                </div>
                {selectedMachineAdvice ? (
                  <div>
                    <div className="font-bold text-fg">
                      {selectedMachineAdvice.actionCue}
                    </div>
                    <p className="mt-0.5 text-[11px] text-fg/85">
                      {selectedMachineAdvice.advice}
                    </p>
                  </div>
                ) : (
                  <p className="text-[11px] text-muted">
                    {hasGeminiKey
                      ? `Tap Get AI Advice for a tip grounded in your ${selectedMachineSummary.sessionCount} past session${selectedMachineSummary.sessionCount === 1 ? '' : 's'}.`
                      : 'Add a Gemini API key in Settings for per-machine history advice.'}
                  </p>
                )}
                {machineAdviceError && (
                  <p className="text-[11px] text-danger">{machineAdviceError}</p>
                )}
              </div>
            )}
        </section>
      )}

      {/* Past Workouts Log */}
      <section className="space-y-2.5">
        <h2 className="px-1 text-xs font-bold uppercase tracking-wider text-muted">
          Completed Trainings
        </h2>

        {completedWorkouts.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-border bg-surface/60 p-6 text-center text-xs text-muted">
            No trainings recorded yet. Start a session in the{' '}
            <strong className="text-fg">Train</strong> tab and snap your first
            machine photo!
          </div>
        ) : (
          completedWorkouts.map((w) => {
            const stats = computeSessionStats(w);
            const expanded = expandedWorkoutId === w.id;
            const start = new Date(w.startedAt);
            const end = w.completedAt ? new Date(w.completedAt) : start;

            return (
              <div
                key={w.id}
                className="overflow-hidden rounded-3xl border border-border bg-surface"
              >
                <button
                  type="button"
                  onClick={() =>
                    setExpandedWorkoutId(expanded ? null : w.id)
                  }
                  className="flex w-full items-center justify-between gap-3 p-4 text-left"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-extrabold capitalize text-fg">
                        {w.workoutDay} Body
                      </span>
                      {w.isDeload && (
                        <span className="rounded bg-warn/15 px-1.5 py-0.5 text-[10px] font-bold text-warn">
                          DELOAD
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-xs text-muted">
                      {start.toLocaleDateString(undefined, {
                        weekday: 'short',
                        month: 'short',
                        day: 'numeric',
                      })}{' '}
                      ·{' '}
                      {start.toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                      –
                      {end.toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2.5 text-[11px] text-muted">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3 w-3 text-accent" />
                        {formatDuration(stats.activeDurationSeconds)}
                      </span>
                      {stats.totalPauseSeconds > 0 && (
                        <span className="inline-flex items-center gap-1 text-warn">
                          <Pause className="h-3 w-3" />
                          {formatDuration(stats.totalPauseSeconds)} pause
                        </span>
                      )}
                      {stats.avgRestSeconds && (
                        <span className="inline-flex items-center gap-1">
                          <Timer className="h-3 w-3 text-success" />
                          ~{formatDuration(stats.avgRestSeconds)} rest
                        </span>
                      )}
                      <span>
                        {w.exercises.length} machine
                        {w.exercises.length === 1 ? '' : 's'} ·{' '}
                        {stats.totalWorkingSets} set
                        {stats.totalWorkingSets === 1 ? '' : 's'}
                      </span>
                    </div>
                  </div>
                  {expanded ? (
                    <ChevronUp className="h-5 w-5 shrink-0 text-muted" />
                  ) : (
                    <ChevronDown className="h-5 w-5 shrink-0 text-muted" />
                  )}
                </button>

                {expanded && (
                  <div className="space-y-3 border-t border-border/70 bg-surface-2/40 p-4">
                    {w.exercises.map((ex) => (
                      <div key={ex.id} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-bold text-fg">
                            {ex.machineNameSnapshot}
                          </span>
                          {typeof ex.transitionSecondsFromPrev === 'number' &&
                            ex.transitionSecondsFromPrev > 0 && (
                              <span className="text-[10px] text-muted">
                                +{formatDuration(ex.transitionSecondsFromPrev)}{' '}
                                transition
                              </span>
                            )}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {ex.sets.map((s, idx) => (
                            <span
                              key={s.id}
                              className="rounded-lg border border-border bg-surface px-2 py-1 font-mono text-[11px] text-fg"
                            >
                              {s.isWarmup ? 'W' : `#${idx + 1}`} {s.weight}
                              {profile.unit}×{s.reps}
                              {s.actualRestSeconds != null ||
                              s.durationSeconds != null
                                ? ` (${[
                                    s.actualRestSeconds != null
                                      ? `${formatDuration(s.actualRestSeconds)} rest`
                                      : null,
                                    s.durationSeconds != null
                                      ? `${s.durationSeconds}s`
                                      : null,
                                  ]
                                    .filter(Boolean)
                                    .join(' · ')})`
                                : ''}
                            </span>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })
        )}
      </section>

      {/* Last 28 Days Calendar */}
      <section className="space-y-3 rounded-3xl border border-border bg-surface p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Calendar className="h-4 w-4 text-accent" />
            <h2 className="text-sm font-bold text-fg">Last 28 Days</h2>
          </div>
          <span className="text-xs text-muted">
            {last28Days.filter((d) => d.active).length} gym days
          </span>
        </div>

        <div className="grid grid-cols-7 gap-1.5">
          {last28Days.map((day) => (
            <div
              key={day.key}
              title={day.key}
              className={`flex h-9 items-center justify-center rounded-xl text-xs font-bold ${
                day.active
                  ? 'bg-accent text-accent-fg'
                  : 'border border-border bg-surface-2/60 text-muted'
              } ${day.isToday ? 'ring-2 ring-success' : ''}`}
            >
              {day.label}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

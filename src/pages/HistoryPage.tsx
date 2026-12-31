import { useMemo, useState } from 'react';
import {
  Calendar,
  ChevronDown,
  ChevronUp,
  Edit3,
  KeyRound,
  Loader2,
  Merge,
  RefreshCw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  mergeMachines,
  softDeleteWorkout,
  updateMachineDetails,
  updateWorkoutNotes,
  updateWorkoutSet,
} from '../db/mutations';
import { ConfirmDialog } from '../components/ConfirmDialog';
import {
  getWorkoutDayLabel,
  type CheckIn,
  type Machine,
  type UserProfile,
  type WorkoutSession,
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
        .filter((w) => Boolean(w.completedAt) && !w.deletedAt)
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
        .filter((m) => !m.archived && !m.deletedAt)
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
  const [aiExpanded, setAiExpanded] = useState(false);
  const [analyzingGlobal, setAnalyzingGlobal] = useState(false);
  const [globalAnalysisError, setGlobalAnalysisError] = useState('');

  const [machineAdviceMap, setMachineAdviceMap] = useState<
    Record<string, ExerciseHistoryAdvice>
  >({});
  const [loadingMachineAdvice, setLoadingMachineAdvice] = useState(false);
  const [machineAdviceError, setMachineAdviceError] = useState('');

  // Machine management (rename / merge duplicates)
  const [managingMachine, setManagingMachine] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [setupDraft, setSetupDraft] = useState('');
  const [mergeTargetId, setMergeTargetId] = useState('');
  const [confirmMerge, setConfirmMerge] = useState(false);
  const [manageMsg, setManageMsg] = useState('');

  // Workout editing & soft deletion
  const [deleteWorkoutId, setDeleteWorkoutId] = useState<string | null>(null);
  const [editingSet, setEditingSet] = useState<{
    workoutId: string;
    exerciseId: string;
    setId: string;
    weight: string;
    reps: string;
  } | null>(null);
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});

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
        selectedMachine.workoutDay === 'both'
          ? 'upper'
          : selectedMachine.workoutDay,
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
        selectedMachine.workoutDay === 'both'
          ? 'upper'
          : selectedMachine.workoutDay,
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
      if (!c.deletedAt) {
        activeDates.add(new Date(c.checkedInAt).toISOString().slice(0, 10));
      }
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
    <div className="space-y-6 px-5 pb-28 pt-safe">
      <header className="pt-5 space-y-4">
        <h1 className="text-2xl font-bold tracking-tight text-fg">History</h1>

        {/* Open Typographic Stat Strip (0 boxes) */}
        <div className="flex items-baseline justify-between border-b border-border pb-4">
          <div>
            <div className="text-2xl font-bold tabular-nums leading-none text-fg">
              {completedWorkouts.length}
            </div>
            <div className="mt-1 text-[11px] text-muted">
              {completedWorkouts.length === 1 ? 'Session' : 'Sessions'}
            </div>
          </div>
          <div>
            <div className="text-2xl font-bold tabular-nums leading-none text-fg">
              {overview.weeklyStreak}w
            </div>
            <div className="mt-1 text-[11px] text-muted">Streak</div>
          </div>
          <div>
            <div className="text-2xl font-bold tabular-nums leading-none text-fg">
              {discoveredMachines.length}
            </div>
            <div className="mt-1 text-[11px] text-muted">
              {discoveredMachines.length === 1 ? 'Machine' : 'Machines'}
            </div>
          </div>
        </div>
      </header>

      {/* AI Coach Analysis (Calm tonal card + disclosure) */}
      <section className="space-y-2.5 rounded-[20px] bg-surface p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-accent">AI Coach</span>
          {globalAnalysis && hasGeminiKey && completedWorkouts.length > 0 && (
            <button
              type="button"
              onClick={handleAnalyzeGlobal}
              disabled={analyzingGlobal}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-muted hover:text-fg disabled:opacity-60"
            >
              <RefreshCw
                className={`h-3 w-3 ${analyzingGlobal ? 'animate-spin' : ''}`}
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
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-muted">
              Add a verified Gemini API key for personalized coaching advice.
            </span>
            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex items-center gap-1 rounded-full bg-accent px-3 py-1.5 text-[11px] font-bold text-accent-fg"
            >
              <KeyRound className="h-3.5 w-3.5" />
              Settings
            </button>
          </div>
        ) : (
          <>
            {globalAnalysisStale && globalAnalysis && (
              <p className="text-[11px] text-warn">
                New workout data logged since last review — tap{' '}
                <strong>Refresh</strong> to update.
              </p>
            )}

            {globalAnalysis ? (
              <div className="space-y-2.5 text-xs">
                <div>
                  <h3 className="text-base font-bold leading-snug text-fg">
                    {globalAnalysis.headline}
                  </h3>
                  <p className="mt-1 text-muted">{globalAnalysis.summary}</p>
                </div>

                {aiExpanded && (
                  <div className="space-y-2.5 border-t border-border pt-3 text-xs text-muted">
                    {globalAnalysis.strengths.length > 0 && (
                      <div>
                        <div className="mb-1 font-semibold text-success">
                          What&apos;s Working
                        </div>
                        <ul className="list-disc space-y-0.5 pl-4 text-fg/85">
                          {globalAnalysis.strengths.map((item, idx) => (
                            <li key={idx}>{item}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {globalAnalysis.focusNext.length > 0 && (
                      <div>
                        <div className="mb-1 font-semibold text-fg">
                          Focus Next
                        </div>
                        <ul className="list-disc space-y-0.5 pl-4 text-fg/85">
                          {globalAnalysis.focusNext.map((item, idx) => (
                            <li key={idx}>{item}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    <div>
                      <span className="font-semibold text-warn">
                        Injury &amp; Recovery:{' '}
                      </span>
                      <span className="text-fg/85">
                        {globalAnalysis.injuryWatch}
                      </span>
                    </div>

                    <div>
                      <span className="font-semibold text-accent">
                        Rest &amp; Pacing:{' '}
                      </span>
                      <span className="text-fg/85">
                        {globalAnalysis.restAndPacingNote}
                      </span>
                    </div>

                    <div className="pt-1 text-[10px] text-muted">
                      {globalAnalysis.modelUsed} ·{' '}
                      {new Date(globalAnalysis.generatedAt).toLocaleString([], {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setAiExpanded((v) => !v)}
                  className="text-xs font-semibold text-fg hover:text-accent"
                >
                  {aiExpanded ? 'Show less ▴' : 'Read full review →'}
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-xs text-muted">
                  Get a concise strength, recovery, and pacing review based on
                  your logged sessions, rest intervals, and progression trends.
                </p>
                <button
                  type="button"
                  onClick={handleAnalyzeGlobal}
                  disabled={analyzingGlobal}
                  className="flex h-11 w-full items-center justify-center gap-2 rounded-full bg-accent text-xs font-bold text-accent-fg active:scale-[0.98] disabled:opacity-60"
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
              <p className="rounded-xl bg-danger/10 px-3 py-2 text-xs text-danger">
                {globalAnalysisError}
              </p>
            )}
          </>
        )}
      </section>

      {/* Open Machine Progression Section */}
      {discoveredMachines.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-fg">Machine Progress</h2>
            <div className="flex items-center gap-3 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setMetric('weight')}
                className={metric === 'weight' ? 'text-fg' : 'text-muted'}
              >
                Weight
              </button>
              <button
                type="button"
                onClick={() => setMetric('e1rm')}
                className={metric === 'e1rm' ? 'text-fg' : 'text-muted'}
              >
                Est. 1RM
              </button>
            </div>
          </div>

          <div className="flex gap-2">
            <select
              value={effectiveMachineId}
              onChange={(e) => {
                setSelectedMachineId(e.target.value);
                setManagingMachine(false);
                setManageMsg('');
              }}
              className="min-w-0 flex-1 rounded-full bg-surface px-4 py-2.5 text-sm font-semibold text-fg focus:outline-none focus:ring-1 focus:ring-accent"
            >
              {discoveredMachines.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
            {selectedMachine && (
              <button
                type="button"
                onClick={() => {
                  const nextOpen = !managingMachine;
                  setManagingMachine(nextOpen);
                  if (nextOpen) {
                    setRenameDraft(selectedMachine.name);
                    setSetupDraft(selectedMachine.setupNotes ?? '');
                    const firstOther = discoveredMachines.find(
                      (m) => m.id !== selectedMachine.id,
                    );
                    setMergeTargetId(firstOther?.id ?? '');
                    setManageMsg('');
                  }
                }}
                aria-label="Manage machine"
                className={`inline-flex shrink-0 items-center gap-1 rounded-full px-3.5 text-xs font-semibold ${
                  managingMachine
                    ? 'bg-accent/15 text-accent'
                    : 'bg-surface text-muted hover:text-fg'
                }`}
              >
                <Edit3 className="h-3.5 w-3.5" />
                Manage
              </button>
            )}
          </div>

          {managingMachine && selectedMachine && (
            <div className="space-y-3 rounded-[20px] bg-surface p-4 text-xs">
              <div className="space-y-2">
                <div className="font-semibold text-fg">
                  Rename or Update Setup
                </div>
                <input
                  type="text"
                  value={renameDraft}
                  onChange={(e) => setRenameDraft(e.target.value)}
                  placeholder="Machine name"
                  className="w-full rounded-xl bg-surface-2 px-3 py-2 text-xs text-fg focus:outline-none focus:ring-1 focus:ring-accent"
                />
                <input
                  type="text"
                  value={setupDraft}
                  onChange={(e) => setSetupDraft(e.target.value)}
                  placeholder="Seat / pad setup note"
                  className="w-full rounded-xl bg-surface-2 px-3 py-2 text-xs text-fg focus:outline-none focus:ring-1 focus:ring-accent"
                />
                <button
                  type="button"
                  onClick={async () => {
                    await updateMachineDetails(selectedMachine.id, {
                      name: renameDraft,
                      setupNotes: setupDraft,
                    });
                    setManageMsg('Saved machine details.');
                  }}
                  className="rounded-full bg-accent px-4 py-1.5 text-xs font-bold text-accent-fg"
                >
                  Save Changes
                </button>
              </div>

              {discoveredMachines.length > 1 && (
                <div className="space-y-2 border-t border-border pt-3">
                  <div className="flex items-center gap-1.5 font-semibold text-warn">
                    <Merge className="h-3.5 w-3.5" />
                    Merge Duplicate Into Another Machine
                  </div>
                  <div className="flex gap-2">
                    <select
                      value={mergeTargetId}
                      onChange={(e) => setMergeTargetId(e.target.value)}
                      className="min-w-0 flex-1 rounded-xl bg-surface-2 px-2.5 py-2 text-xs text-fg"
                    >
                      {discoveredMachines
                        .filter((m) => m.id !== selectedMachine.id)
                        .map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name}
                          </option>
                        ))}
                    </select>
                    <button
                      type="button"
                      disabled={!mergeTargetId}
                      onClick={() => setConfirmMerge(true)}
                      className="shrink-0 rounded-full bg-warn/15 px-3.5 py-2 text-xs font-bold text-warn disabled:opacity-50"
                    >
                      Merge
                    </button>
                  </div>
                </div>
              )}

              {manageMsg && <p className="text-xs text-success">{manageMsg}</p>}
            </div>
          )}

          <ProgressChart points={machineSeries} unit={profile.unit} />

          {/* Quiet AI Machine Advice */}
          {selectedMachine &&
            selectedMachineSummary &&
            selectedMachineSummary.sessionCount > 0 && (
              <div className="space-y-1.5 rounded-[20px] bg-surface p-3.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-accent">
                    AI Advice · {selectedMachine.name}
                  </span>
                  {hasGeminiKey && (
                    <button
                      type="button"
                      disabled={loadingMachineAdvice}
                      onClick={handleFetchMachineAdvice}
                      className="text-[11px] font-semibold text-fg hover:text-accent disabled:opacity-60"
                    >
                      {loadingMachineAdvice
                        ? 'Loading…'
                        : selectedMachineAdvice
                          ? 'Refresh'
                          : 'Get Advice'}
                    </button>
                  )}
                </div>
                {selectedMachineAdvice ? (
                  <div>
                    <div className="font-semibold text-fg">
                      {selectedMachineAdvice.actionCue}
                    </div>
                    <p className="mt-0.5 text-[11px] text-muted">
                      {selectedMachineAdvice.advice}
                    </p>
                  </div>
                ) : (
                  <p className="text-[11px] text-muted">
                    {hasGeminiKey
                      ? `Tap Get Advice for a tip grounded in your ${selectedMachineSummary.sessionCount} past session${selectedMachineSummary.sessionCount === 1 ? '' : 's'}.`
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

      {/* Calm Hairline Completed Trainings Timeline */}
      <section className="space-y-2">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">
          Completed Trainings
        </h2>

        {completedWorkouts.length === 0 ? (
          <div className="rounded-[20px] bg-surface p-6 text-center text-xs text-muted">
            No trainings recorded yet. Start a session in the{' '}
            <strong className="text-fg">Train</strong> tab and log your first
            machine!
          </div>
        ) : (
          <div className="divide-y divide-border">
            {completedWorkouts.map((w) => {
              const stats = computeSessionStats(w);
              const expanded = expandedWorkoutId === w.id;
              const start = new Date(w.startedAt);
              const end = w.completedAt ? new Date(w.completedAt) : start;

              return (
                <div key={w.id}>
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedWorkoutId(expanded ? null : w.id)
                    }
                    className="flex w-full items-center justify-between gap-3 py-3.5 text-left"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-fg">
                          {getWorkoutDayLabel(w.workoutDay)}
                        </span>
                        {w.isDeload && (
                          <span className="rounded-full bg-warn/15 px-2 py-0.5 text-[10px] font-bold text-warn">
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
                        · {formatDuration(stats.activeDurationSeconds)}
                        {stats.avgRestSeconds
                          ? ` · ~${formatDuration(stats.avgRestSeconds)} rest`
                          : ''}
                        {stats.totalPauseSeconds > 0
                          ? ` · ${formatDuration(stats.totalPauseSeconds)} pause`
                          : ''}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5 text-xs tabular-nums text-muted">
                      <span>
                        {stats.totalWorkingSets} set
                        {stats.totalWorkingSets === 1 ? '' : 's'}
                      </span>
                      {expanded ? (
                        <ChevronUp className="h-4 w-4" />
                      ) : (
                        <ChevronDown className="h-4 w-4" />
                      )}
                    </div>
                  </button>

                  {expanded && (
                    <div className="mb-3 space-y-3 rounded-[20px] bg-surface p-4">
                      <div className="text-[11px] text-muted">
                        {start.toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                        –
                        {end.toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}{' '}
                        · {w.exercises.length} machine
                        {w.exercises.length === 1 ? '' : 's'}
                      </div>
                      {w.exercises.map((ex) => (
                        <div key={ex.id} className="space-y-1.5">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-semibold text-fg">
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
                            {ex.sets.map((s, idx) => {
                              const isEditingThis =
                                editingSet?.workoutId === w.id &&
                                editingSet.exerciseId === ex.id &&
                                editingSet.setId === s.id;
                              if (isEditingThis && editingSet) {
                                return (
                                  <form
                                    key={s.id}
                                    onSubmit={async (e) => {
                                      e.preventDefault();
                                      await updateWorkoutSet(w.id, ex.id, s.id, {
                                        weight: Number(editingSet.weight),
                                        reps: Number(editingSet.reps),
                                      });
                                      setEditingSet(null);
                                    }}
                                    className="inline-flex items-center gap-1 rounded-full bg-surface-2 px-2 py-1 text-[11px]"
                                  >
                                    <input
                                      type="number"
                                      step="0.5"
                                      min="0"
                                      value={editingSet.weight}
                                      onChange={(e) =>
                                        setEditingSet({
                                          ...editingSet,
                                          weight: e.target.value,
                                        })
                                      }
                                      className="w-12 rounded bg-bg px-1 py-0.5 text-center font-mono text-fg"
                                    />
                                    <span className="text-muted">×</span>
                                    <input
                                      type="number"
                                      min="1"
                                      value={editingSet.reps}
                                      onChange={(e) =>
                                        setEditingSet({
                                          ...editingSet,
                                          reps: e.target.value,
                                        })
                                      }
                                      className="w-10 rounded bg-bg px-1 py-0.5 text-center font-mono text-fg"
                                    />
                                    <button
                                      type="submit"
                                      className="rounded-full bg-accent px-2 py-0.5 font-bold text-accent-fg"
                                    >
                                      OK
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setEditingSet(null)}
                                      className="px-1 text-muted"
                                    >
                                      ×
                                    </button>
                                  </form>
                                );
                              }
                              return (
                                <button
                                  key={s.id}
                                  type="button"
                                  title="Tap to edit weight or reps"
                                  onClick={() =>
                                    setEditingSet({
                                      workoutId: w.id,
                                      exerciseId: ex.id,
                                      setId: s.id,
                                      weight: String(s.weight),
                                      reps: String(s.reps),
                                    })
                                  }
                                  className="rounded-full bg-surface-2 px-2.5 py-1 font-mono text-[11px] text-fg hover:text-accent"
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
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ))}

                      <div className="space-y-2 border-t border-border pt-3">
                        <input
                          type="text"
                          value={noteDrafts[w.id] ?? w.notes ?? ''}
                          onChange={(e) =>
                            setNoteDrafts((prev) => ({
                              ...prev,
                              [w.id]: e.target.value,
                            }))
                          }
                          onBlur={() => {
                            if (noteDrafts[w.id] !== undefined) {
                              void updateWorkoutNotes(w.id, noteDrafts[w.id]);
                            }
                          }}
                          placeholder="Add a session note (saved automatically)…"
                          className="w-full rounded-xl bg-surface-2 px-3 py-2 text-xs text-fg placeholder:text-muted/60 focus:outline-none focus:ring-1 focus:ring-accent"
                        />
                        <div className="flex justify-end">
                          <button
                            type="button"
                            onClick={() => setDeleteWorkoutId(w.id)}
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-danger hover:underline"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Delete Workout
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Last 28 Days Calendar */}
      <section className="space-y-3 pt-1">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Calendar className="h-4 w-4 text-muted" />
            <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">
              Last 28 Days
            </h2>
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
              className={`flex h-9 items-center justify-center rounded-xl text-xs font-semibold ${
                day.active
                  ? 'bg-accent text-accent-fg'
                  : 'bg-surface text-muted'
              } ${day.isToday ? 'ring-1 ring-success' : ''}`}
            >
              {day.label}
            </div>
          ))}
        </div>
      </section>

      <ConfirmDialog
        open={confirmMerge}
        title="Merge duplicate machine?"
        description={`All past sets recorded on "${selectedMachine?.name ?? ''}" will be moved into "${discoveredMachines.find((m) => m.id === mergeTargetId)?.name ?? ''}", and the duplicate entry will be archived.`}
        confirmLabel="Merge Machines"
        cancelLabel="Cancel"
        tone="accent"
        onCancel={() => setConfirmMerge(false)}
        onConfirm={async () => {
          setConfirmMerge(false);
          if (selectedMachine && mergeTargetId) {
            await mergeMachines(selectedMachine.id, mergeTargetId);
            setSelectedMachineId(mergeTargetId);
            setManagingMachine(false);
          }
        }}
      />

      <ConfirmDialog
        open={deleteWorkoutId !== null}
        title="Delete this workout?"
        description="This removes the workout from your history and charts (with a sync tombstone so backups won't restore it)."
        confirmLabel="Delete Workout"
        cancelLabel="Cancel"
        tone="danger"
        onCancel={() => setDeleteWorkoutId(null)}
        onConfirm={async () => {
          const id = deleteWorkoutId;
          setDeleteWorkoutId(null);
          if (id) {
            await softDeleteWorkout(id);
            if (expandedWorkoutId === id) setExpandedWorkoutId(null);
          }
        }}
      />
    </div>
  );
}

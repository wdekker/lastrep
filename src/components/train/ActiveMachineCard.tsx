import { useEffect, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Edit3,
  Minus,
  Plus,
  ShieldAlert,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  roundToStep,
  type MachineCoachRecommendation,
} from '../../coaching/engine';
import type { ExerciseHistoryAdvice } from '../../services/coachAnalysis';
import {
  JOINT_AREA_LABELS,
  type EffortLevel,
  type ExerciseLog,
  type JointArea,
  type Machine,
  type PainLevel,
  type UserProfile,
} from '../../types/models';
import { coachTextTone, formatDuration, JOINT_QUICK_LIST } from './formatters';

export interface ActiveSetTimingMeta {
  startedAt?: string;
  durationSeconds?: number;
  actualRestSeconds?: number;
}

interface ActiveMachineCardProps {
  profile: UserProfile;
  exercise: ExerciseLog;
  machine: Machine;
  recommendation: MachineCoachRecommendation | null;
  weight: number;
  reps: number;
  detectedPinWeight: number | null;
  sessionLastWorkingSetMs: number | null;
  onNotifyRestComplete: (restKey: number) => void;
  hasGeminiKey: boolean;
  historySessionCount: number;
  advice: ExerciseHistoryAdvice | null;
  loadingAdvice: boolean;
  adviceError: string;
  onChangeWeight: (next: number | ((prev: number) => number)) => void;
  onChangeReps: (next: number | ((prev: number) => number)) => void;
  onRecordSet: (params: {
    isWarmup: boolean;
    weightOverride?: number;
    repsOverride?: number;
    effort: EffortLevel;
    painLevel: PainLevel;
    painJoint: JointArea;
    timing: ActiveSetTimingMeta;
  }) => Promise<void>;
  onDeleteSet: (setId: string) => Promise<void>;
  onSaveMachineDetails: (patch: {
    name: string;
    setupNotes?: string;
    weightStep: number;
    isUnilateral: boolean;
  }) => Promise<void>;
  onRefreshAdvice: () => Promise<void>;
  onRefreshAiTips: () => Promise<void>;
}

const EFFORT_LABELS: Record<EffortLevel, string> = {
  easy: 'Easy',
  solid: 'Solid',
  near_limit: 'Hard',
};

const PAIN_LABELS: Record<PainLevel, string> = {
  none: 'OK',
  mild: 'Tight',
  sharp: 'Pain',
};

/**
 * Calm Focus active machine view owning its own 1s rest/set timer tick,
 * inline machine editor, progressive-disclosure Feel controls, and form/AI tips.
 */
export function ActiveMachineCard({
  profile,
  exercise,
  machine,
  recommendation,
  weight,
  reps,
  detectedPinWeight,
  sessionLastWorkingSetMs,
  onNotifyRestComplete,
  hasGeminiKey,
  historySessionCount,
  advice,
  loadingAdvice,
  adviceError,
  onChangeWeight,
  onChangeReps,
  onRecordSet,
  onDeleteSet,
  onSaveMachineDetails,
  onRefreshAdvice,
  onRefreshAiTips,
}: ActiveMachineCardProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState('');
  const [editSetup, setEditSetup] = useState('');
  const [editStep, setEditStep] = useState(5);
  const [editUnilateral, setEditUnilateral] = useState(false);

  const [showFeelControls, setShowFeelControls] = useState(false);
  const [effort, setEffort] = useState<EffortLevel>('solid');
  const [painLevel, setPainLevel] = useState<PainLevel>('none');
  const [painJoint, setPainJoint] = useState<JointArea>('elbow');
  const [showDetails, setShowDetails] = useState(false);
  const [refreshingTips, setRefreshingTips] = useState(false);

  const [activeSetState, setActiveSetState] = useState<{
    setNumber: number;
    startedAtMs: number;
    lockedRestSeconds?: number;
  } | null>(null);

  const workingSetsOnCurrent = exercise.sets.filter((s) => !s.isWarmup).length;
  const nextSetNumber = workingSetsOnCurrent + 1;
  const lastWorkingSet = [...exercise.sets]
    .reverse()
    .find((s) => !s.isWarmup);

  const restStartMs =
    sessionLastWorkingSetMs ??
    (lastWorkingSet ? Date.parse(lastWorkingSet.loggedAt) || null : null);
  const isDoingCurrentSet = Boolean(
    activeSetState && activeSetState.setNumber === nextSetNumber,
  );

  // Isolated 1s timer only while resting or timing a set
  useEffect(() => {
    if (!restStartMs && !isDoingCurrentSet) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [restStartMs, isDoingCurrentSet]);

  const restElapsedSec = restStartMs
    ? Math.max(0, Math.floor((nowMs - restStartMs) / 1000))
    : 0;
  const setElapsedSec =
    isDoingCurrentSet && activeSetState
      ? Math.max(0, Math.floor((nowMs - activeSetState.startedAtMs) / 1000))
      : 0;

  useEffect(() => {
    if (
      restStartMs &&
      !isDoingCurrentSet &&
      restElapsedSec >= profile.defaultRestSeconds
    ) {
      onNotifyRestComplete(restStartMs);
    }
  }, [
    restStartMs,
    isDoingCurrentSet,
    restElapsedSec,
    profile.defaultRestSeconds,
    onNotifyRestComplete,
  ]);

  const step = machine.weightStep ?? 2.5;
  const targetSets = recommendation?.targetSets ?? machine.targetSets;
  const sharpPainLogged = exercise.sets.some((s) => s.painLevel === 'sharp');
  const restReady =
    !isDoingCurrentSet &&
    restStartMs !== null &&
    restElapsedSec >= profile.defaultRestSeconds;
  const restPct = restStartMs
    ? Math.min(100, Math.round((restElapsedSec / profile.defaultRestSeconds) * 100))
    : 0;

  const handleStartCurrentSet = () => {
    const now = Date.now();
    const lockedRestSeconds = restStartMs
      ? Math.max(1, Math.round((now - restStartMs) / 1000))
      : undefined;
    setActiveSetState({
      setNumber: nextSetNumber,
      startedAtMs: now,
      lockedRestSeconds,
    });
    setNowMs(now);
  };

  const handleRecord = async (
    isWarmup: boolean,
    weightOverride?: number,
    repsOverride?: number,
  ) => {
    const now = Date.now();
    const usingActiveSet = Boolean(!isWarmup && isDoingCurrentSet && activeSetState);
    const actualRestSeconds = isWarmup
      ? undefined
      : usingActiveSet
        ? activeSetState!.lockedRestSeconds
        : restStartMs
          ? Math.max(1, Math.round((now - restStartMs) / 1000))
          : undefined;

    await onRecordSet({
      isWarmup,
      weightOverride,
      repsOverride,
      effort,
      painLevel,
      painJoint,
      timing: {
        startedAt: usingActiveSet
          ? new Date(activeSetState!.startedAtMs).toISOString()
          : undefined,
        durationSeconds: usingActiveSet
          ? Math.max(1, Math.round((now - activeSetState!.startedAtMs) / 1000))
          : undefined,
        actualRestSeconds,
      },
    });

    if (!isWarmup) {
      setPainLevel('none');
      setShowFeelControls(false);
      setActiveSetState(null);
      setNowMs(now);
    }
  };

  const openInlineEdit = () => {
    setEditName(machine.name);
    setEditSetup(machine.setupNotes ?? '');
    setEditStep(machine.weightStep);
    setEditUnilateral(Boolean(machine.isUnilateral));
    setEditing(true);
  };

  const saveInlineEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSaveMachineDetails({
      name: editName.trim() || machine.name,
      setupNotes: editSetup.trim() || undefined,
      weightStep: editStep > 0 ? editStep : 2.5,
      isUnilateral: editUnilateral,
    });
    setEditing(false);
  };

  const metaParts: string[] = [];
  if (recommendation?.lastWeight != null) {
    metaParts.push(
      `Last: ${recommendation.lastWeight} ${profile.unit}${
        recommendation.lastAvgReps != null
          ? ` × ~${recommendation.lastAvgReps}`
          : ''
      }`,
    );
  }
  if (machine.setupNotes) {
    metaParts.push(machine.setupNotes);
  }

  const feelExpanded = showFeelControls || painLevel !== 'none';

  return (
    <section className="space-y-5 pt-2">
      {/* Open Machine Title + 1-line Target Eyebrow */}
      <div className="space-y-1.5">
        {recommendation && (
          <div
            className={`flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-semibold ${coachTextTone(recommendation.status)}`}
          >
            <span className="tabular-nums">
              Target {recommendation.targetWeight} {profile.unit} ×{' '}
              {recommendation.targetMinReps}–{recommendation.targetMaxReps}
            </span>
            <span className="font-normal text-muted">
              · {recommendation.headline}
            </span>
          </div>
        )}

        <div className="flex items-center gap-3">
          {machine.photoDataUrl && (
            <img
              src={machine.photoDataUrl}
              alt={machine.name}
              className="h-11 w-11 shrink-0 rounded-xl object-cover"
            />
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5">
                <h2 className="truncate text-2xl font-bold tracking-tight text-fg">
                  {machine.name}
                </h2>
                <button
                  type="button"
                  onClick={openInlineEdit}
                  aria-label="Edit machine details"
                  className="shrink-0 rounded-full p-1 text-muted hover:bg-surface hover:text-fg"
                >
                  <Edit3 className="h-3.5 w-3.5" />
                </button>
              </div>
              <span className="shrink-0 text-xs font-medium tabular-nums text-muted">
                Set {nextSetNumber}/{targetSets}
              </span>
            </div>
            {metaParts.length > 0 && (
              <p className="mt-0.5 truncate text-xs text-muted">
                {metaParts.join(' · ')}
              </p>
            )}
          </div>
        </div>

        {recommendation?.safetyNote && (
          <p className="pt-0.5 text-xs font-medium text-warn">
            {recommendation.safetyNote}
          </p>
        )}
      </div>

      {/* Optional inline edit drawer */}
      {editing && (
        <form
          onSubmit={saveInlineEdit}
          className="space-y-2.5 rounded-[20px] bg-surface p-4"
        >
          <input
            type="text"
            value={editName}
            onChange={(e) => setEditName(e.target.value)}
            placeholder="Machine name"
            className="w-full rounded-xl bg-surface-2 px-3 py-2 text-sm text-fg focus:outline-none focus:ring-1 focus:ring-accent"
          />
          <div className="grid grid-cols-3 gap-2">
            <input
              type="text"
              value={editSetup}
              onChange={(e) => setEditSetup(e.target.value)}
              placeholder="Seat / pad note"
              className="col-span-2 rounded-xl bg-surface-2 px-3 py-2 text-xs text-fg focus:outline-none focus:ring-1 focus:ring-accent"
            />
            <input
              type="number"
              step="0.5"
              min="0.5"
              value={editStep}
              onChange={(e) => setEditStep(Number(e.target.value))}
              placeholder="Step"
              className="rounded-xl bg-surface-2 px-2 py-2 text-center text-xs text-fg focus:outline-none focus:ring-1 focus:ring-accent"
            />
          </div>
          <label className="flex cursor-pointer items-center gap-2 px-1 text-xs text-fg">
            <input
              type="checkbox"
              checked={editUnilateral}
              onChange={(e) => setEditUnilateral(e.target.checked)}
              className="h-4 w-4 accent-accent"
            />
            <span>Per side (L/R unilateral machine)</span>
          </label>
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="rounded-full px-3 py-1.5 text-xs font-medium text-muted hover:text-fg"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-full bg-accent px-4 py-1.5 text-xs font-bold text-accent-fg"
            >
              Save
            </button>
          </div>
        </form>
      )}

      {/* Slim Inline Rest / Active Set Pill */}
      {isDoingCurrentSet && activeSetState ? (
        <div className="flex items-center justify-between gap-2 rounded-full bg-accent/12 px-4 py-2.5 text-xs">
          <div className="flex items-center gap-2 font-semibold text-accent">
            <span className="h-2 w-2 animate-pulse rounded-full bg-accent" />
            <span>
              Doing Set {nextSetNumber}
              {activeSetState.lockedRestSeconds != null
                ? ` · Rested ${formatDuration(activeSetState.lockedRestSeconds)}`
                : ''}
            </span>
          </div>
          <div className="flex items-center gap-3">
            <span className="font-mono text-sm font-bold tabular-nums text-fg">
              {formatDuration(setElapsedSec)}
            </span>
            <button
              type="button"
              onClick={() => setActiveSetState(null)}
              className="text-[11px] font-medium text-muted hover:text-fg"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : restStartMs !== null ? (
        <div
          className={`flex items-center justify-between gap-3 rounded-full px-4 py-2.5 text-xs ${
            restReady ? 'bg-success/12' : 'bg-surface'
          }`}
        >
          <div className="flex items-center gap-2.5">
            <span
              className={`font-medium ${restReady ? 'text-success' : 'text-muted'}`}
            >
              {restReady ? 'Rest complete' : 'Resting'}
            </span>
            <span className="font-mono text-sm font-bold tabular-nums text-fg">
              {formatDuration(restElapsedSec)}
            </span>
            <span className="hidden h-1 w-14 overflow-hidden rounded-full bg-surface-2 sm:inline-block">
              <span
                className={`block h-full rounded-full transition-all duration-500 ${
                  restReady ? 'bg-success' : 'bg-accent'
                }`}
                style={{ width: `${restPct}%` }}
              />
            </span>
          </div>
          <button
            type="button"
            onClick={handleStartCurrentSet}
            className="shrink-0 text-xs font-semibold text-accent active:scale-95"
          >
            Start Set {nextSetNumber}
          </button>
        </div>
      ) : (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={handleStartCurrentSet}
            className="text-xs font-medium text-muted hover:text-accent"
          >
            Start Set {nextSetNumber} timer (optional)
          </button>
        </div>
      )}

      {/* Sharp pain stop warning */}
      {sharpPainLogged && (
        <div className="flex items-start gap-2.5 rounded-[20px] bg-danger/12 p-3.5 text-xs text-danger">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            <strong>Stop this machine for today.</strong> Move to a pain-free
            station — LastRep will lower this weight next time.
          </span>
        </div>
      )}

      {/* Large Borderless Tonal Weight & Reps Steppers */}
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-[20px] bg-surface px-3 py-4 text-center">
          <div className="mb-2.5 flex items-center justify-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
            <span>Weight ({profile.unit})</span>
            {detectedPinWeight === weight && (
              <span className="rounded-full bg-accent/15 px-1.5 py-0.5 text-[9px] font-bold normal-case text-accent">
                Pin read
              </span>
            )}
          </div>
          <div className="flex items-center justify-between gap-1">
            <button
              type="button"
              onClick={() =>
                onChangeWeight((w) => Math.max(0, roundToStep(w - step, step)))
              }
              aria-label="Decrease weight"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-surface-2 text-fg transition active:scale-95"
            >
              <Minus className="h-4 w-4" />
            </button>
            <input
              type="number"
              step="0.5"
              min="0"
              value={weight}
              onChange={(e) =>
                onChangeWeight(Math.max(0, Number(e.target.value)))
              }
              className="w-16 bg-transparent text-center font-mono text-3xl font-bold tabular-nums leading-none text-fg focus:outline-none"
            />
            <button
              type="button"
              onClick={() => onChangeWeight((w) => roundToStep(w + step, step))}
              aria-label="Increase weight"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-surface-2 text-fg transition active:scale-95"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="rounded-[20px] bg-surface px-3 py-4 text-center">
          <div className="mb-2.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
            Reps{machine.isUnilateral ? ' (L/R)' : ''}
          </div>
          <div className="flex items-center justify-between gap-1">
            <button
              type="button"
              onClick={() => onChangeReps((r) => Math.max(1, r - 1))}
              aria-label="Decrease reps"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-surface-2 text-fg transition active:scale-95"
            >
              <Minus className="h-4 w-4" />
            </button>
            <input
              type="number"
              min="1"
              max="50"
              value={reps}
              onChange={(e) =>
                onChangeReps(Math.max(1, Number(e.target.value)))
              }
              className="w-14 bg-transparent text-center font-mono text-3xl font-bold tabular-nums leading-none text-fg focus:outline-none"
            />
            <button
              type="button"
              onClick={() => onChangeReps((r) => r + 1)}
              aria-label="Increase reps"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-surface-2 text-fg transition active:scale-95"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Progressive Disclosure Effort & Comfort Control */}
      <div className="space-y-2">
        <button
          type="button"
          onClick={() => setShowFeelControls((v) => !v)}
          className="flex w-full items-center justify-between rounded-full bg-surface px-4 py-2.5 text-xs text-muted transition hover:text-fg"
        >
          <span>
            Feel:{' '}
            <strong className="font-semibold text-fg">
              {EFFORT_LABELS[effort]} ·{' '}
              <span
                className={
                  painLevel === 'sharp'
                    ? 'text-danger'
                    : painLevel === 'mild'
                      ? 'text-warn'
                      : 'text-fg'
                }
              >
                {PAIN_LABELS[painLevel]}
              </span>
            </strong>
          </span>
          <span className="font-medium">
            {feelExpanded ? 'Hide ▴' : 'Adjust ▾'}
          </span>
        </button>

        {feelExpanded && (
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <div className="flex gap-1 rounded-full bg-surface p-1">
                {(
                  [
                    { id: 'easy', label: 'Easy' },
                    { id: 'solid', label: 'Solid' },
                    { id: 'near_limit', label: 'Hard' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setEffort(opt.id)}
                    className={`flex-1 rounded-full py-1.5 text-[11px] font-semibold transition-colors ${
                      effort === opt.id
                        ? opt.id === 'near_limit'
                          ? 'bg-warn/20 text-warn'
                          : 'bg-surface-2 text-fg'
                        : 'text-muted hover:text-fg'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <div className="flex gap-1 rounded-full bg-surface p-1">
                {(
                  [
                    { id: 'none', label: 'OK' },
                    { id: 'mild', label: 'Tight' },
                    { id: 'sharp', label: 'Pain' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setPainLevel(opt.id)}
                    className={`flex-1 rounded-full py-1.5 text-[11px] font-semibold transition-colors ${
                      painLevel === opt.id
                        ? opt.id === 'sharp'
                          ? 'bg-danger/20 text-danger'
                          : opt.id === 'mild'
                            ? 'bg-warn/20 text-warn'
                            : 'bg-surface-2 text-success'
                        : 'text-muted hover:text-fg'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {painLevel !== 'none' && (
              <div className="flex flex-wrap items-center gap-1.5 rounded-2xl bg-surface px-3 py-2.5">
                <span className="text-[11px] font-medium text-muted">
                  Joint:
                </span>
                {JOINT_QUICK_LIST.map((j) => (
                  <button
                    key={j}
                    type="button"
                    onClick={() => setPainJoint(j)}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                      painJoint === j
                        ? 'bg-warn text-slate-950'
                        : 'bg-surface-2 text-muted'
                    }`}
                  >
                    {JOINT_AREA_LABELS[j]}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Single Focal Primary CTA */}
      <button
        type="button"
        onClick={() => handleRecord(false)}
        className={`flex h-13 w-full items-center justify-center gap-2 rounded-[20px] text-[15px] font-bold transition active:scale-[0.98] ${
          isDoingCurrentSet
            ? 'bg-success text-slate-950'
            : 'bg-accent text-accent-fg'
        }`}
      >
        <Check className="h-5 w-5 stroke-[2.5]" />
        {isDoingCurrentSet
          ? `Finish & Record Set ${nextSetNumber} (${weight} ${profile.unit} × ${reps})`
          : `Record Set ${nextSetNumber} (${weight} ${profile.unit} × ${reps})`}
      </button>

      {/* Hairline Logged Sets */}
      {exercise.sets.length > 0 && (
        <div className="divide-y divide-border pt-1">
          {exercise.sets.map((s, idx) => (
            <div
              key={s.id}
              className="flex items-center justify-between py-2.5 text-xs"
            >
              <div className="flex items-center gap-3 tabular-nums">
                <span className="w-6 font-mono text-[11px] font-semibold text-muted">
                  {s.isWarmup ? 'W' : `#${idx + 1}`}
                </span>
                <span className="font-mono text-sm font-semibold text-fg">
                  {s.weight} {profile.unit} × {s.reps}
                </span>
                {(s.actualRestSeconds != null || s.durationSeconds != null) && (
                  <span className="text-[11px] text-muted">
                    {[
                      s.actualRestSeconds != null
                        ? `${formatDuration(s.actualRestSeconds)} rest`
                        : null,
                      s.durationSeconds != null
                        ? `${s.durationSeconds}s`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => onDeleteSet(s.id)}
                aria-label="Delete set"
                className="rounded-full p-1 text-muted hover:text-danger"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Collapsible Form Cues, AI History Advice & Warm-Up */}
      {(machine.formCues.length > 0 ||
        (recommendation?.warmups.length ?? 0) > 0 ||
        historySessionCount > 0) && (
        <div className="border-t border-border pt-3">
          <button
            type="button"
            onClick={() => setShowDetails((v) => !v)}
            className="flex w-full items-center justify-between gap-2 text-xs font-medium text-muted hover:text-fg"
          >
            <span className="flex min-w-0 items-center gap-2">
              <span className="shrink-0">
                Form cues, AI advice &amp; warm-ups
              </span>
              {!showDetails && advice && (
                <span className="truncate rounded-full bg-surface px-2 py-0.5 text-[10px] font-semibold text-accent">
                  {advice.actionCue}
                </span>
              )}
            </span>
            {showDetails ? (
              <ChevronUp className="h-4 w-4 shrink-0" />
            ) : (
              <ChevronDown className="h-4 w-4 shrink-0" />
            )}
          </button>

          {showDetails && (
            <div className="mt-3 space-y-3 text-xs">
              <div className="space-y-1.5 rounded-[20px] bg-surface p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-accent">
                    <Sparkles className="h-3.5 w-3.5" />
                    History-Based AI Advice
                  </span>
                  {hasGeminiKey && historySessionCount > 0 && (
                    <button
                      type="button"
                      disabled={loadingAdvice}
                      onClick={onRefreshAdvice}
                      className="text-[11px] font-semibold text-fg hover:text-accent disabled:opacity-60"
                    >
                      {loadingAdvice
                        ? 'Loading…'
                        : advice
                          ? 'Refresh'
                          : 'Get Advice'}
                    </button>
                  )}
                </div>
                {advice ? (
                  <div>
                    <div className="font-semibold text-fg">
                      {advice.actionCue}
                    </div>
                    <p className="mt-0.5 text-[11px] text-muted">
                      {advice.advice}
                    </p>
                  </div>
                ) : historySessionCount === 0 ? (
                  <p className="text-[11px] text-muted">
                    Log your first session here to unlock history-based AI
                    advice.
                  </p>
                ) : (
                  <p className="text-[11px] text-muted">
                    {loadingAdvice
                      ? 'Checking your past sessions on this machine…'
                      : hasGeminiKey
                        ? 'Tap Get Advice for a concise tip based on your past numbers.'
                        : 'Add a Gemini API key in Settings for history-based AI advice.'}
                  </p>
                )}
                {adviceError && (
                  <p className="text-[11px] text-danger">{adviceError}</p>
                )}
              </div>

              {recommendation && recommendation.warmups.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {recommendation.warmups.map((wu, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => handleRecord(true, wu.weight, wu.reps)}
                      className="rounded-full bg-surface px-3 py-1.5 font-semibold text-fg hover:bg-surface-2"
                    >
                      + Warm-up {wu.weight} {profile.unit} × {wu.reps}
                    </button>
                  ))}
                </div>
              )}

              {machine.formCues.length > 0 && (
                <ul className="list-disc space-y-1.5 pl-5 text-muted">
                  {machine.formCues.map((cue, idx) => (
                    <li key={idx}>{cue}</li>
                  ))}
                </ul>
              )}

              {hasGeminiKey && (
                <button
                  type="button"
                  disabled={refreshingTips}
                  onClick={async () => {
                    setRefreshingTips(true);
                    try {
                      await onRefreshAiTips();
                    } finally {
                      setRefreshingTips(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-accent hover:underline disabled:opacity-60"
                >
                  <Sparkles className="h-3 w-3" />
                  {refreshingTips ? 'Updating tips…' : 'Refresh AI tips'}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

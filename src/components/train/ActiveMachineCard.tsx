import { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Edit3,
  Info,
  Minus,
  Play,
  Plus,
  ShieldAlert,
  Sparkles,
  Timer,
  Trash2,
} from 'lucide-react';
import {
  roundToStep,
  type MachineCoachRecommendation,
} from '../../coaching/engine';
import type { ExerciseHistoryAdvice } from '../../services/coachAnalysis';
import { playRestChime } from '../../services/gymFeedback';
import {
  JOINT_AREA_LABELS,
  type EffortLevel,
  type ExerciseLog,
  type JointArea,
  type Machine,
  type PainLevel,
  type UserProfile,
} from '../../types/models';
import { coachTone, formatDuration, JOINT_QUICK_LIST } from './formatters';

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

/**
 * Focused active machine card owning its own 1s rest/set timer tick,
 * inline machine editor, effort/comfort controls, and collapsible form/AI tips.
 */
export function ActiveMachineCard({
  profile,
  exercise,
  machine,
  recommendation,
  weight,
  reps,
  detectedPinWeight,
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
  const vibratedRestKeyRef = useRef<number | null>(null);

  const workingSetsOnCurrent = exercise.sets.filter((s) => !s.isWarmup).length;
  const nextSetNumber = workingSetsOnCurrent + 1;
  const lastWorkingSet = [...exercise.sets]
    .reverse()
    .find((s) => !s.isWarmup);

  const restStartMs = lastWorkingSet
    ? Date.parse(lastWorkingSet.loggedAt) || null
    : null;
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
      vibratedRestKeyRef.current !== restStartMs &&
      restElapsedSec >= profile.defaultRestSeconds
    ) {
      vibratedRestKeyRef.current = restStartMs;
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        navigator.vibrate([120, 80, 120]);
      }
      if (profile.restChimeEnabled) {
        playRestChime();
      }
    }
  }, [
    restStartMs,
    isDoingCurrentSet,
    restElapsedSec,
    profile.defaultRestSeconds,
    profile.restChimeEnabled,
  ]);

  const step = machine.weightStep ?? 2.5;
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

  return (
    <section className="overflow-hidden rounded-3xl border border-border bg-surface shadow-md">
      {/* Machine Header */}
      <div className="flex items-center gap-3 border-b border-border/70 p-4">
        {machine.photoDataUrl && (
          <img
            src={machine.photoDataUrl}
            alt={machine.name}
            className="h-14 w-14 shrink-0 rounded-2xl border border-border object-cover"
          />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <h2 className="truncate text-lg font-extrabold text-fg">
              {machine.name}
            </h2>
            <button
              type="button"
              onClick={openInlineEdit}
              aria-label="Edit machine details"
              className="rounded-lg p-1 text-muted hover:bg-surface-2 hover:text-fg"
            >
              <Edit3 className="h-3.5 w-3.5" />
            </button>
          </div>
          <p className="text-xs text-muted">
            {machine.setupNotes
              ? machine.setupNotes
              : `Step ±${step} ${profile.unit} · Set ${nextSetNumber} of ${recommendation?.targetSets ?? machine.targetSets}`}
          </p>
        </div>
      </div>

      {/* Optional inline edit drawer */}
      {editing && (
        <form
          onSubmit={saveInlineEdit}
          className="space-y-2.5 border-b border-border bg-surface-2/60 p-3.5"
        >
          <input
            type="text"
            value={editName}
            onChange={(e) => setEditName(e.target.value)}
            placeholder="Machine name"
            className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm text-fg"
          />
          <div className="grid grid-cols-3 gap-2">
            <input
              type="text"
              value={editSetup}
              onChange={(e) => setEditSetup(e.target.value)}
              placeholder="Seat / pad note"
              className="col-span-2 rounded-xl border border-border bg-surface px-3 py-2 text-xs text-fg"
            />
            <input
              type="number"
              step="0.5"
              min="0.5"
              value={editStep}
              onChange={(e) => setEditStep(Number(e.target.value))}
              placeholder="Step"
              className="rounded-xl border border-border bg-surface px-2 py-2 text-center text-xs text-fg"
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
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="rounded-lg px-3 py-1.5 text-xs text-muted"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-lg bg-accent px-3 py-1.5 text-xs font-bold text-accent-fg"
            >
              Save
            </button>
          </div>
        </form>
      )}

      <div className="space-y-4 p-4">
        {/* Coach Target Banner */}
        {recommendation && (
          <div
            className={`rounded-2xl border p-3.5 ${coachTone(recommendation.status)}`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold uppercase tracking-wide">
                Target · Set {nextSetNumber}
              </span>
              <span className="font-mono text-sm font-extrabold">
                {recommendation.targetWeight} {profile.unit} ×{' '}
                {recommendation.targetMinReps}–{recommendation.targetMaxReps}
              </span>
            </div>
            <p className="mt-1 text-xs text-fg/90">{recommendation.reason}</p>
            {recommendation.safetyNote && (
              <p className="mt-1 text-xs font-semibold text-fg">
                ⚠ {recommendation.safetyNote}
              </p>
            )}
          </div>
        )}

        {/* Live Rest / Active Set Timer */}
        {isDoingCurrentSet && activeSetState ? (
          <div className="flex items-center justify-between gap-2 rounded-2xl border border-accent/50 bg-accent/15 px-3.5 py-2.5 text-xs">
            <div className="flex items-center gap-2 font-bold text-accent">
              <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-accent" />
              <span>
                Doing Set {nextSetNumber}
                {activeSetState.lockedRestSeconds != null
                  ? ` · Rested ${formatDuration(activeSetState.lockedRestSeconds)}`
                  : ''}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <span className="font-mono text-sm font-extrabold text-fg">
                {formatDuration(setElapsedSec)}
              </span>
              <button
                type="button"
                onClick={() => setActiveSetState(null)}
                className="rounded-lg bg-surface/80 px-2 py-1 text-[10px] font-bold text-muted hover:text-fg"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : restStartMs !== null ? (
          <div
            className={`overflow-hidden rounded-2xl border ${
              restReady
                ? 'border-success/50 bg-success/10'
                : 'border-border bg-surface-2/70'
            }`}
          >
            <div className="h-1 w-full bg-surface-2">
              <div
                className={`h-full transition-all duration-500 ${
                  restReady ? 'bg-success' : 'bg-accent'
                }`}
                style={{ width: `${restPct}%` }}
              />
            </div>
            <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 text-xs">
              <div className="flex items-center gap-2 font-semibold text-fg">
                <Timer
                  className={`h-4 w-4 ${
                    restReady ? 'text-success' : 'text-accent'
                  }`}
                />
                <span>
                  {restReady ? 'Rest complete' : 'Resting'}
                  {' · '}
                  <span className="font-mono font-extrabold">
                    {formatDuration(restElapsedSec)}
                  </span>
                </span>
              </div>
              <button
                type="button"
                onClick={handleStartCurrentSet}
                className="inline-flex h-8 shrink-0 items-center gap-1 rounded-xl bg-accent px-3 text-[11px] font-bold text-accent-fg active:scale-95"
              >
                <Play className="h-3 w-3 fill-current" />
                Start Set {nextSetNumber}
              </button>
            </div>
          </div>
        ) : (
          <div className="flex justify-end">
            <button
              type="button"
              onClick={handleStartCurrentSet}
              className="inline-flex h-8 items-center gap-1 rounded-xl border border-border bg-surface-2 px-3 text-[11px] font-semibold text-muted hover:text-fg active:scale-95"
            >
              <Play className="h-3 w-3 fill-current text-accent" />
              Start Set {nextSetNumber} timer (optional)
            </button>
          </div>
        )}

        {/* Sharp pain stop warning */}
        {sharpPainLogged && (
          <div className="flex items-start gap-2 rounded-2xl border border-danger/50 bg-danger/15 p-3 text-xs text-danger">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              <strong>Stop this machine for today.</strong> Move to a pain-free
              station — LastRep will lower this weight next time.
            </span>
          </div>
        )}

        {/* Weight & Reps Steppers */}
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-2xl border border-border bg-surface-2 p-3">
            <div className="mb-1.5 flex items-center justify-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-muted">
              <span>Weight ({profile.unit})</span>
              {detectedPinWeight === weight && (
                <span className="rounded-full bg-accent/15 px-1.5 py-0.5 text-[9px] font-bold text-accent">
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
                className="flex h-12 w-12 items-center justify-center rounded-xl border border-border bg-surface text-fg active:scale-95"
              >
                <Minus className="h-5 w-5" />
              </button>
              <input
                type="number"
                step="0.5"
                min="0"
                value={weight}
                onChange={(e) =>
                  onChangeWeight(Math.max(0, Number(e.target.value)))
                }
                className="w-14 bg-transparent text-center font-mono text-xl font-extrabold text-fg focus:outline-none"
              />
              <button
                type="button"
                onClick={() =>
                  onChangeWeight((w) => roundToStep(w + step, step))
                }
                aria-label="Increase weight"
                className="flex h-12 w-12 items-center justify-center rounded-xl border border-border bg-surface text-fg active:scale-95"
              >
                <Plus className="h-5 w-5" />
              </button>
            </div>
          </div>

          <div className="rounded-2xl border border-border bg-surface-2 p-3">
            <div className="mb-1.5 text-center text-[11px] font-bold uppercase tracking-wider text-muted">
              Actual Reps{machine.isUnilateral ? ' (L/R)' : ''}
            </div>
            <div className="flex items-center justify-between gap-1">
              <button
                type="button"
                onClick={() => onChangeReps((r) => Math.max(1, r - 1))}
                aria-label="Decrease reps"
                className="flex h-12 w-12 items-center justify-center rounded-xl border border-border bg-surface text-fg active:scale-95"
              >
                <Minus className="h-5 w-5" />
              </button>
              <input
                type="number"
                min="1"
                max="50"
                value={reps}
                onChange={(e) =>
                  onChangeReps(Math.max(1, Number(e.target.value)))
                }
                className="w-12 bg-transparent text-center font-mono text-xl font-extrabold text-fg focus:outline-none"
              />
              <button
                type="button"
                onClick={() => onChangeReps((r) => r + 1)}
                aria-label="Increase reps"
                className="flex h-12 w-12 items-center justify-center rounded-xl border border-border bg-surface text-fg active:scale-95"
              >
                <Plus className="h-5 w-5" />
              </button>
            </div>
          </div>
        </div>

        {/* Effort & Comfort Row */}
        <div className="grid grid-cols-2 gap-2">
          <div className="grid grid-cols-3 gap-1 rounded-xl border border-border bg-surface-2 p-1">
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
                className={`h-8 rounded-lg text-[11px] font-bold ${
                  effort === opt.id
                    ? opt.id === 'near_limit'
                      ? 'bg-warn/25 text-warn'
                      : 'bg-accent text-accent-fg'
                    : 'text-muted'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-3 gap-1 rounded-xl border border-border bg-surface-2 p-1">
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
                className={`h-8 rounded-lg text-[11px] font-bold ${
                  painLevel === opt.id
                    ? opt.id === 'sharp'
                      ? 'bg-danger/25 text-danger'
                      : opt.id === 'mild'
                        ? 'bg-warn/25 text-warn'
                        : 'bg-success/20 text-success'
                    : 'text-muted'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {painLevel !== 'none' && (
          <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-warn/30 bg-surface-2/70 p-2">
            <span className="text-[11px] font-semibold text-muted">Joint:</span>
            {JOINT_QUICK_LIST.map((j) => (
              <button
                key={j}
                type="button"
                onClick={() => setPainJoint(j)}
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                  painJoint === j
                    ? 'bg-warn text-slate-950'
                    : 'bg-surface text-muted'
                }`}
              >
                {JOINT_AREA_LABELS[j]}
              </button>
            ))}
          </div>
        )}

        {/* Primary Record Set CTA */}
        <button
          type="button"
          onClick={() => handleRecord(false)}
          className={`flex h-13 w-full items-center justify-center gap-2 rounded-2xl text-base font-extrabold shadow-md active:scale-[0.98] ${
            isDoingCurrentSet
              ? 'bg-success text-slate-950'
              : 'bg-accent text-accent-fg'
          }`}
        >
          <Check className="h-5 w-5 stroke-[2.6]" />
          {isDoingCurrentSet
            ? `Finish & Record Set ${nextSetNumber} (${weight} ${profile.unit} × ${reps})`
            : `Record Set ${nextSetNumber} (${weight} ${profile.unit} × ${reps})`}
        </button>

        {/* Logged Sets on This Machine */}
        {exercise.sets.length > 0 && (
          <div className="space-y-1.5 pt-1">
            {exercise.sets.map((s, idx) => (
              <div
                key={s.id}
                className="flex items-center justify-between rounded-xl border border-border/70 bg-surface-2/50 px-3 py-2 text-xs"
              >
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="font-mono font-bold text-accent">
                    {s.isWarmup ? 'W' : `#${idx + 1}`}
                  </span>
                  <span className="font-mono font-bold text-fg">
                    {s.weight} {profile.unit} × {s.reps}
                  </span>
                  {s.actualRestSeconds != null && (
                    <span className="text-[11px] text-muted">
                      · {formatDuration(s.actualRestSeconds)} rest
                    </span>
                  )}
                  {s.durationSeconds != null && (
                    <span className="text-[11px] text-muted">
                      · {s.durationSeconds}s set
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => onDeleteSet(s.id)}
                  aria-label="Delete set"
                  className="text-muted hover:text-danger"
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
          <div className="border-t border-border/60 pt-2">
            <button
              type="button"
              onClick={() => setShowDetails((v) => !v)}
              className="flex w-full items-center justify-between gap-2 text-xs font-semibold text-muted hover:text-fg"
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <Info className="h-3.5 w-3.5 shrink-0 text-accent" />
                <span className="shrink-0">
                  Form cues, AI advice &amp; warm-ups
                </span>
                {!showDetails && advice && (
                  <span className="truncate rounded-full bg-accent/15 px-2 py-0.5 text-[10px] font-bold text-accent">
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
              <div className="mt-2.5 space-y-2.5 text-xs">
                <div className="space-y-1.5 rounded-2xl border border-accent/30 bg-accent/10 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 font-bold text-accent">
                      <Sparkles className="h-3.5 w-3.5" />
                      History-Based AI Advice
                    </span>
                    {hasGeminiKey && historySessionCount > 0 && (
                      <button
                        type="button"
                        disabled={loadingAdvice}
                        onClick={onRefreshAdvice}
                        className="rounded-lg bg-surface/80 px-2 py-0.5 text-[10px] font-bold text-fg disabled:opacity-60"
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
                      <div className="font-bold text-fg">{advice.actionCue}</div>
                      <p className="mt-0.5 text-[11px] text-fg/85">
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
                  <div className="flex flex-wrap gap-1.5">
                    {recommendation.warmups.map((wu, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => handleRecord(true, wu.weight, wu.reps)}
                        className="rounded-xl border border-border bg-surface-2 px-2.5 py-1.5 font-semibold text-fg"
                      >
                        + Warm-up {wu.weight} {profile.unit} × {wu.reps}
                      </button>
                    ))}
                  </div>
                )}
                {machine.formCues.length > 0 && (
                  <ul className="list-disc space-y-1 pl-5 text-muted">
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
                    className="inline-flex items-center gap-1 rounded-xl border border-accent/30 bg-accent/10 px-2.5 py-1.5 text-[11px] font-bold text-accent disabled:opacity-60"
                  >
                    <Sparkles className="h-3 w-3" />
                    {refreshingTips ? 'Updating tips…' : 'Refresh AI tips'}
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

import { useState } from 'react';
import { CheckCircle2, MapPin, X } from 'lucide-react';
import type { WeeklyCoachOverview } from '../../coaching/engine';
import { distanceInMeters, getCurrentPosition } from '../../services/location';
import {
  getSplitConfig,
  getWorkoutDayLabel,
  JOINT_AREA_LABELS,
  type Gym,
  type UserProfile,
  type WorkoutDay,
  type WorkoutSession,
} from '../../types/models';
import { formatDuration } from './formatters';

export interface FinishedWorkoutSummary {
  workoutDay: WorkoutDay;
  activeDurationSeconds: number;
  totalPauseSeconds: number;
  machinesCount: number;
  workingSets: number;
  avgRestSeconds: number | null;
}

interface IdleTrainViewProps {
  profile: UserProfile;
  gym: Gym | undefined;
  overview: WeeklyCoachOverview;
  lastFinishedSummary: FinishedWorkoutSummary | null;
  onDismissSummary: () => void;
  onStartTraining: (
    day: WorkoutDay,
    isDeload: boolean,
    readiness?: WorkoutSession['readiness'],
  ) => Promise<void>;
}

const READINESS_LABELS = {
  fresh: 'Fresh',
  normal: 'Normal',
  tired: 'Tired',
} as const;

export function IdleTrainView({
  profile,
  gym,
  overview,
  lastFinishedSummary,
  onDismissSummary,
  onStartTraining,
}: IdleTrainViewProps) {
  const [manualDayOverride, setManualDayOverride] =
    useState<WorkoutDay | null>(null);
  const [selectedReadiness, setSelectedReadiness] = useState<
    NonNullable<WorkoutSession['readiness']>
  >('normal');
  const [readinessOpen, setReadinessOpen] = useState(false);
  const [careDetailsOpen, setCareDetailsOpen] = useState(false);
  const [nearGymMsg, setNearGymMsg] = useState<string | null>(null);
  const [checkingNearGym, setCheckingNearGym] = useState(false);

  const splitConfig = getSplitConfig(profile.splitType);
  const selectedDay =
    manualDayOverride && splitConfig.days.some((d) => d.id === manualDayOverride)
      ? manualDayOverride
      : splitConfig.days.some((d) => d.id === profile.nextWorkoutDay)
        ? profile.nextWorkoutDay
        : splitConfig.days[0].id;
  const selectedDayOption =
    splitConfig.days.find((d) => d.id === selectedDay) ?? splitConfig.days[0];

  const hasCareNotes = Boolean(
    overview.armOverloadWarning ||
      overview.deloadRecommended ||
      overview.recentPainAlerts.length > 0,
  );
  const shortCareWhisper = overview.armOverloadWarning
    ? `Arm load high (${overview.weeklyArmSets} sets) · lighter today`
    : overview.deloadRecommended
      ? `${overview.consecutiveTrainingWeeks} weeks straight · deload suggested`
      : overview.recentPainAlerts[0]
        ? `Watching ${JOINT_AREA_LABELS[overview.recentPainAlerts[0].joint].toLowerCase()} on ${overview.recentPainAlerts[0].machineName}`
        : '';

  const goalDots = Math.min(Math.max(overview.weeklyGoal, 1), 7);

  return (
    <div className="flex min-h-[calc(100dvh-5rem)] flex-col px-5 pb-28 pt-safe">
      {/* Quiet Header with Weekly Progress Dots */}
      <header className="flex items-center justify-between pt-5 pb-2">
        <div>
          <p className="text-xs font-medium text-muted">
            {gym?.name ?? 'LastRep'}
          </p>
          <h1 className="text-xl font-bold tracking-tight text-fg">
            Hey, {profile.displayName}
          </h1>
        </div>
        <div className="flex flex-col items-end gap-1.5">
          <div
            className="flex items-center gap-1.5"
            aria-label={`${overview.thisWeekSessions} of ${overview.weeklyGoal} workouts this week`}
          >
            {Array.from({ length: goalDots }).map((_, idx) => (
              <span
                key={idx}
                className={`h-2 w-2 rounded-full ${
                  idx < overview.thisWeekSessions ? 'bg-accent' : 'bg-surface-2'
                }`}
              />
            ))}
          </div>
          <span className="text-[11px] text-muted">
            {overview.thisWeekSessions}/{overview.weeklyGoal} this week
            {overview.weeklyStreak > 0 ? ` · ${overview.weeklyStreak}w` : ''}
          </span>
        </div>
      </header>

      {/* Subtle Near-Gym GPS Check (only if gym location saved) */}
      {gym?.lat != null && gym?.lng != null && (
        <div className="mt-2 flex items-center justify-between gap-2 text-xs text-muted">
          <span className="truncate">
            {nearGymMsg ?? `Saved location: ${gym.name}`}
          </span>
          <button
            type="button"
            disabled={checkingNearGym}
            onClick={async () => {
              setCheckingNearGym(true);
              try {
                const pos = await getCurrentPosition();
                const dist = Math.round(
                  distanceInMeters(pos, { lat: gym.lat!, lng: gym.lng! }),
                );
                setNearGymMsg(
                  dist <= 350
                    ? `You're at ${gym.name} (~${dist}m)!`
                    : `${dist >= 1000 ? `${(dist / 1000).toFixed(1)} km` : `${dist} m`} from ${gym.name}.`,
                );
              } catch (err) {
                setNearGymMsg(
                  err instanceof Error
                    ? err.message
                    : 'Could not read location.',
                );
              } finally {
                setCheckingNearGym(false);
              }
            }}
            className="inline-flex shrink-0 items-center gap-1 font-medium text-accent disabled:opacity-60"
          >
            <MapPin className="h-3.5 w-3.5" />
            {checkingNearGym ? 'Checking…' : `Near ${gym.name}?`}
          </button>
        </div>
      )}

      {/* Session Complete Summary (Calm borderless tonal card) */}
      {lastFinishedSummary && (
        <div className="mt-4 rounded-[20px] bg-surface p-4">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-success">
              <CheckCircle2 className="h-4 w-4" />
              <span>
                {getWorkoutDayLabel(lastFinishedSummary.workoutDay)} Training
                Complete!
              </span>
            </div>
            <button
              type="button"
              onClick={onDismissSummary}
              aria-label="Dismiss summary"
              className="text-muted hover:text-fg"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="mt-3 flex items-baseline justify-between gap-2 border-t border-border pt-3 text-center">
            <div>
              <div className="font-mono text-base font-bold tabular-nums text-fg">
                {formatDuration(lastFinishedSummary.activeDurationSeconds)}
              </div>
              <div className="text-[11px] text-muted">Active</div>
            </div>
            <div>
              <div className="font-mono text-base font-bold tabular-nums text-fg">
                {lastFinishedSummary.machinesCount} ·{' '}
                {lastFinishedSummary.workingSets}s
              </div>
              <div className="text-[11px] text-muted">Machines · Sets</div>
            </div>
            <div>
              <div className="font-mono text-base font-bold tabular-nums text-fg">
                {lastFinishedSummary.avgRestSeconds
                  ? formatDuration(lastFinishedSummary.avgRestSeconds)
                  : '—'}
              </div>
              <div className="text-[11px] text-muted">Avg Rest</div>
            </div>
          </div>
          {lastFinishedSummary.totalPauseSeconds > 0 && (
            <p className="mt-2 text-[11px] text-muted">
              Included {formatDuration(lastFinishedSummary.totalPauseSeconds)}{' '}
              in pauses.
            </p>
          )}
        </div>
      )}

      {/* Open Borderless Start Training Hero */}
      <section className="my-auto py-10 text-center">
        {splitConfig.days.length > 1 && (
          <div className="inline-flex gap-6 border-b border-border">
            {splitConfig.days.map((d) => {
              const active = selectedDay === d.id;
              return (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => setManualDayOverride(d.id)}
                  className={`-mb-px border-b-2 pb-2 text-sm font-semibold transition-colors ${
                    active
                      ? 'border-accent text-fg'
                      : 'border-transparent text-muted hover:text-fg'
                  }`}
                >
                  {d.label}
                </button>
              );
            })}
          </div>
        )}

        <h2 className="mt-6 text-4xl font-bold tracking-tight text-fg">
          {selectedDayOption.label}
        </h2>
        <p className="mt-1.5 text-sm text-muted">{selectedDayOption.subtitle}</p>

        {/* Quiet Readiness Disclosure Pill */}
        <div className="mt-5 flex flex-col items-center gap-2">
          <button
            type="button"
            onClick={() => setReadinessOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-full bg-surface px-4 py-1.5 text-xs text-muted hover:text-fg"
          >
            <span>
              Feeling{' '}
              <strong className="font-semibold text-fg">
                {READINESS_LABELS[selectedReadiness]}
              </strong>
            </span>
            <span>{readinessOpen ? '▴' : '▾'}</span>
          </button>

          {readinessOpen && (
            <div className="inline-flex gap-1 rounded-full bg-surface p-1">
              {(
                [
                  { id: 'fresh', label: 'Fresh' },
                  { id: 'normal', label: 'Normal' },
                  { id: 'tired', label: 'Tired' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setSelectedReadiness(opt.id);
                    setReadinessOpen(false);
                  }}
                  className={`rounded-full px-3.5 py-1 text-xs font-semibold transition-colors ${
                    selectedReadiness === opt.id
                      ? 'bg-surface-2 text-fg'
                      : 'text-muted hover:text-fg'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Single Focal CTA */}
        <div className="mt-8 space-y-3">
          <button
            type="button"
            onClick={() => {
              setManualDayOverride(null);
              void onStartTraining(selectedDay, false, selectedReadiness);
            }}
            className="flex h-14 w-full items-center justify-center rounded-[20px] bg-accent text-base font-bold text-accent-fg transition active:scale-[0.98]"
          >
            Start Training
          </button>

          {overview.deloadRecommended && (
            <button
              type="button"
              onClick={() =>
                onStartTraining(selectedDay, true, selectedReadiness)
              }
              className="text-xs font-medium text-muted hover:text-warn"
            >
              or start a recovery deload (~80%)
            </button>
          )}
        </div>
      </section>

      {/* Quiet Single-Line Coach Care Whisper */}
      {hasCareNotes && (
        <div className="border-t border-border pt-3 text-xs">
          <div className="flex items-center justify-between gap-2 text-muted">
            <span className="truncate">{shortCareWhisper}</span>
            <button
              type="button"
              onClick={() => setCareDetailsOpen((v) => !v)}
              className="shrink-0 font-semibold text-fg hover:text-accent"
            >
              {careDetailsOpen ? 'Hide' : 'Details'}
            </button>
          </div>
          {careDetailsOpen && (
            <div className="mt-2 space-y-1.5 rounded-[20px] bg-surface p-3.5 text-xs text-muted">
              {overview.armOverloadWarning && (
                <p>{overview.armOverloadWarning}</p>
              )}
              {overview.deloadRecommended && overview.deloadReason && (
                <p>{overview.deloadReason}</p>
              )}
              {overview.recentPainAlerts[0] && (
                <p>
                  Recent {overview.recentPainAlerts[0].level}{' '}
                  {JOINT_AREA_LABELS[overview.recentPainAlerts[0].joint]} note on{' '}
                  <strong className="text-fg">
                    {overview.recentPainAlerts[0].machineName}
                  </strong>{' '}
                  — LastRep will adjust weight automatically.
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

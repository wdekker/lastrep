import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Flame,
  MapPin,
  Play,
  Sparkles,
  X,
} from 'lucide-react';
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
import { LastRepLogo } from '../LastRepLogo';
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
    WorkoutSession['readiness']
  >('normal');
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

  const progressPct = Math.min(
    100,
    Math.round(
      (overview.thisWeekSessions / Math.max(1, overview.weeklyGoal)) * 100,
    ),
  );

  return (
    <div className="space-y-5 px-4 pb-28 pt-safe">
      <header className="flex items-center justify-between pt-4">
        <div className="flex items-center gap-3">
          <LastRepLogo size="md" />
          <div>
            <p className="text-xs font-medium text-muted">
              LastRep · {gym?.name ?? 'My Gym'}
            </p>
            <h1 className="text-xl font-extrabold tracking-tight text-fg">
              Hey, {profile.displayName}
            </h1>
          </div>
        </div>
        <div className="flex items-center gap-1.5 rounded-2xl border border-border bg-surface px-3 py-2">
          <Flame
            className={`h-4 w-4 ${
              overview.weeklyStreak > 0 ? 'text-warn' : 'text-muted'
            }`}
          />
          <span className="text-xs font-bold text-fg">
            {overview.thisWeekSessions}/{overview.weeklyGoal} wk
          </span>
        </div>
      </header>

      {gym?.lat != null && gym?.lng != null && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border bg-surface px-3.5 py-2 text-xs">
          <span className="text-muted">
            {nearGymMsg ?? `Check distance to ${gym.name}`}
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
            className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-accent/15 px-2.5 py-1 text-[11px] font-bold text-accent disabled:opacity-60"
          >
            <MapPin className="h-3 w-3" />
            {checkingNearGym ? 'Checking…' : `Near ${gym.name}?`}
          </button>
        </div>
      )}

      {lastFinishedSummary && (
        <div className="rounded-3xl border border-success/40 bg-success/10 p-4">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold text-success">
              <CheckCircle2 className="h-5 w-5" />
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
          <div className="mt-2 grid grid-cols-3 gap-2 text-center">
            <div className="rounded-xl bg-surface/80 p-2">
              <div className="font-mono text-sm font-bold text-fg">
                {formatDuration(lastFinishedSummary.activeDurationSeconds)}
              </div>
              <div className="text-[10px] text-muted">Active Time</div>
            </div>
            <div className="rounded-xl bg-surface/80 p-2">
              <div className="font-mono text-sm font-bold text-fg">
                {lastFinishedSummary.machinesCount} ·{' '}
                {lastFinishedSummary.workingSets}s
              </div>
              <div className="text-[10px] text-muted">Machines · Sets</div>
            </div>
            <div className="rounded-xl bg-surface/80 p-2">
              <div className="font-mono text-sm font-bold text-fg">
                {lastFinishedSummary.avgRestSeconds
                  ? formatDuration(lastFinishedSummary.avgRestSeconds)
                  : '—'}
              </div>
              <div className="text-[10px] text-muted">Avg Rest</div>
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

      <section className="rounded-3xl border border-border bg-gradient-to-b from-accent/15 via-surface to-surface p-6 text-center shadow-lg">
        {splitConfig.days.length > 1 && (
          <div className="mx-auto inline-flex flex-wrap justify-center rounded-xl border border-border bg-surface-2 p-1 text-xs font-bold">
            {splitConfig.days.map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => setManualDayOverride(d.id)}
                className={`rounded-lg px-3.5 py-1.5 transition-colors ${
                  selectedDay === d.id
                    ? 'bg-accent text-accent-fg'
                    : 'text-muted hover:text-fg'
                }`}
              >
                {d.label}
              </button>
            ))}
          </div>
        )}

        <h2 className="mt-4 text-3xl font-extrabold tracking-tight text-fg">
          {selectedDayOption.label}
        </h2>
        <p className="mt-1 text-xs text-muted">{selectedDayOption.subtitle}</p>

        <div className="mt-4 flex items-center justify-center gap-1.5">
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
              onClick={() => setSelectedReadiness(opt.id)}
              className={`rounded-full border px-3 py-1 text-[11px] font-semibold transition-colors ${
                selectedReadiness === opt.id
                  ? 'border-accent bg-accent/15 text-accent'
                  : 'border-border bg-surface-2 text-muted hover:text-fg'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => {
            setManualDayOverride(null);
            void onStartTraining(selectedDay, false, selectedReadiness);
          }}
          className="mt-5 flex h-14 w-full items-center justify-center gap-2.5 rounded-2xl bg-accent text-base font-extrabold text-accent-fg shadow-lg transition active:scale-[0.98]"
        >
          <Play className="h-5 w-5 fill-current" />
          Start Training
        </button>

        {overview.deloadRecommended && (
          <button
            type="button"
            onClick={() =>
              onStartTraining(selectedDay, true, selectedReadiness)
            }
            className="mt-2.5 flex h-11 w-full items-center justify-center gap-1.5 rounded-2xl border border-warn/40 bg-warn/10 text-xs font-bold text-warn active:scale-[0.98]"
          >
            <Sparkles className="h-4 w-4" />
            Start Recovery Deload (~80%)
          </button>
        )}

        <p className="mt-4 text-[11px] text-muted">
          Walk to your first machine, snap a photo, and LastRep guides your
          weight &amp; reps.
        </p>
      </section>

      <div className="rounded-2xl border border-border bg-surface px-4 py-3">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-fg">Weekly Goal</span>
          <span className="text-muted">
            {overview.thisWeekSessions} of {overview.weeklyGoal} workouts
            {overview.weeklyStreak > 0 ? ` · ${overview.weeklyStreak}w streak` : ''}
          </span>
        </div>
        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-surface-2">
          <div
            className="h-full rounded-full bg-accent transition-all"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>

      {(overview.armOverloadWarning ||
        overview.deloadRecommended ||
        overview.recentPainAlerts.length > 0) && (
        <div className="space-y-2 rounded-2xl border border-warn/35 bg-warn/10 p-3.5 text-xs text-fg">
          <div className="flex items-center gap-1.5 font-bold text-warn">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            Coach Care Note
          </div>
          {overview.armOverloadWarning && (
            <p className="text-fg/90">{overview.armOverloadWarning}</p>
          )}
          {overview.deloadRecommended && overview.deloadReason && (
            <p className="text-fg/90">{overview.deloadReason}</p>
          )}
          {overview.recentPainAlerts[0] && (
            <p className="text-fg/90">
              Recent {overview.recentPainAlerts[0].level}{' '}
              {JOINT_AREA_LABELS[overview.recentPainAlerts[0].joint]} note on{' '}
              <strong>{overview.recentPainAlerts[0].machineName}</strong> —
              LastRep will adjust weight automatically.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

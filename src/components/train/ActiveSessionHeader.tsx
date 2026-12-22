import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Clock, Pause, Play } from 'lucide-react';
import { computeSessionStats } from '../../coaching/engine';
import { getWorkoutDayLabel, type WorkoutSession } from '../../types/models';
import { formatDuration } from './formatters';

interface ActiveSessionHeaderProps {
  activeWorkout: WorkoutSession;
  onTogglePause: () => Promise<void>;
  onFinish: () => Promise<void>;
}

/**
 * Sticky active workout header owning its own isolated 1s timer tick so the
 * rest of TrainPage does not re-render every second.
 */
export function ActiveSessionHeader({
  activeWorkout,
  onTogglePause,
  onFinish,
}: ActiveSessionHeaderProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const sessionStats = useMemo(
    () => computeSessionStats(activeWorkout, nowMs),
    [activeWorkout, nowMs],
  );

  const isPaused = sessionStats.isCurrentlyPaused;

  return (
    <>
      <header className="sticky top-0 z-20 -mx-4 flex items-center justify-between gap-2 border-b border-border bg-bg/95 px-4 py-3 backdrop-blur-md">
        <div className="flex items-center gap-2.5">
          <span
            className={`h-2.5 w-2.5 rounded-full ${
              isPaused ? 'bg-warn' : 'animate-pulse bg-success'
            }`}
          />
          <div>
            <div className="flex items-center gap-1.5 text-sm font-extrabold text-fg">
              <span>{getWorkoutDayLabel(activeWorkout.workoutDay)}</span>
              <span className="font-mono text-xs font-semibold text-accent">
                {formatDuration(sessionStats.activeDurationSeconds)}
              </span>
              {activeWorkout.isDeload && (
                <span className="rounded bg-warn/20 px-1.5 py-0.5 text-[10px] font-bold text-warn">
                  DELOAD
                </span>
              )}
            </div>
            <div className="text-[11px] text-muted">
              {isPaused
                ? 'Paused'
                : `${activeWorkout.exercises.length} machine${
                    activeWorkout.exercises.length === 1 ? '' : 's'
                  } · ${sessionStats.totalWorkingSets} set${
                    sessionStats.totalWorkingSets === 1 ? '' : 's'
                  }`}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onTogglePause}
            className={`flex h-10 items-center gap-1 rounded-xl border px-3 text-xs font-bold active:scale-95 ${
              isPaused
                ? 'border-warn bg-warn/20 text-warn'
                : 'border-border bg-surface text-fg'
            }`}
          >
            {isPaused ? (
              <>
                <Play className="h-3.5 w-3.5 fill-current" />
                Resume
              </>
            ) : (
              <>
                <Pause className="h-3.5 w-3.5" />
                Pause
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onFinish}
            aria-label="Finish and save training"
            className="flex h-10 items-center gap-1 rounded-xl border border-success/40 bg-success/15 px-3 text-xs font-bold text-success active:scale-95"
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            Finish
          </button>
        </div>
      </header>

      {isPaused && (
        <div className="flex items-center justify-between rounded-2xl border border-warn/40 bg-warn/15 px-4 py-3 text-xs text-warn">
          <div className="flex items-center gap-2 font-bold">
            <Clock className="h-4 w-4" />
            <span>
              Training paused (total pauses:{' '}
              {formatDuration(sessionStats.totalPauseSeconds)})
            </span>
          </div>
          <button
            type="button"
            onClick={onTogglePause}
            className="rounded-lg bg-warn px-2.5 py-1 text-xs font-bold text-slate-950"
          >
            Resume
          </button>
        </div>
      )}
    </>
  );
}

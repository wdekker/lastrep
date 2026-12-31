import { useEffect, useMemo, useState } from 'react';
import { Clock } from 'lucide-react';
import { computeSessionStats } from '../../coaching/engine';
import { getWorkoutDayLabel, type WorkoutSession } from '../../types/models';
import { formatDuration } from './formatters';

interface ActiveSessionHeaderProps {
  activeWorkout: WorkoutSession;
  onTogglePause: () => Promise<void>;
  onFinish: () => Promise<void>;
}

/**
 * Minimal sticky workout header owning its own isolated 1s timer tick so the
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
      <header className="sticky top-0 z-20 -mx-4 flex items-center justify-between gap-2 border-b border-border bg-bg/92 px-4 py-3 backdrop-blur-md">
        <div className="flex min-w-0 items-center gap-2 text-[13px]">
          <span
            className={`h-2 w-2 shrink-0 rounded-full ${
              isPaused ? 'bg-warn' : 'bg-success'
            }`}
          />
          <span className="truncate font-semibold text-muted">
            {getWorkoutDayLabel(activeWorkout.workoutDay)}
          </span>
          <span className="font-mono tabular-nums font-semibold text-fg">
            {formatDuration(sessionStats.activeDurationSeconds)}
          </span>
          {sessionStats.totalWorkingSets > 0 && (
            <span className="hidden text-xs text-muted sm:inline">
              · {sessionStats.totalWorkingSets} set
              {sessionStats.totalWorkingSets === 1 ? '' : 's'}
            </span>
          )}
          {activeWorkout.isDeload && (
            <span className="rounded-full bg-warn/15 px-2 py-0.5 text-[10px] font-bold text-warn">
              DELOAD
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={onTogglePause}
            className={`h-9 rounded-full px-3 text-xs font-semibold transition-colors active:scale-95 ${
              isPaused
                ? 'bg-warn/15 text-warn'
                : 'text-muted hover:bg-surface hover:text-fg'
            }`}
          >
            {isPaused ? 'Resume' : 'Pause'}
          </button>

          <button
            type="button"
            onClick={onFinish}
            aria-label="Finish and save training"
            className="h-9 rounded-full px-3 text-xs font-semibold text-success transition-colors hover:bg-success/10 active:scale-95"
          >
            Finish
          </button>
        </div>
      </header>

      {isPaused && (
        <div className="flex items-center justify-between rounded-2xl bg-warn/10 px-4 py-2.5 text-xs text-warn">
          <div className="flex items-center gap-2 font-semibold">
            <Clock className="h-3.5 w-3.5" />
            <span>
              Paused · {formatDuration(sessionStats.totalPauseSeconds)}
            </span>
          </div>
          <button
            type="button"
            onClick={onTogglePause}
            className="font-bold text-warn underline underline-offset-2"
          >
            Resume
          </button>
        </div>
      )}
    </>
  );
}

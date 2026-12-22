import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';

interface MachineScanCardProps {
  photoThumb: string | null;
  statusSteps: string[];
  startedAtMs: number | null;
  onCancelToManual: () => void;
}

/**
 * Live AI scan card owning its own 250ms elapsed timer tick.
 */
export function MachineScanCard({
  photoThumb,
  statusSteps,
  startedAtMs,
  onCancelToManual,
}: MachineScanCardProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (startedAtMs === null) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [startedAtMs]);

  return (
    <div className="space-y-3 rounded-3xl border border-accent/40 bg-surface p-5 text-center">
      {photoThumb && (
        <img
          src={photoThumb}
          alt="Machine being identified"
          className="mx-auto h-36 w-full max-w-xs rounded-2xl object-cover"
        />
      )}
      <div className="flex items-center justify-center gap-2 text-sm font-bold text-accent">
        <Loader2 className="h-5 w-5 animate-spin" />
        <span>
          {statusSteps[statusSteps.length - 1] ?? 'Identifying machine…'}
        </span>
      </div>
      {startedAtMs !== null && (
        <div className="font-mono text-xs text-muted">
          Elapsed: {(Math.max(0, nowMs - startedAtMs) / 1000).toFixed(1)}s
        </div>
      )}
      {statusSteps.length > 0 && (
        <ul className="mx-auto max-w-xs space-y-1 rounded-2xl border border-border bg-surface-2/70 p-2.5 text-left font-mono text-[11px] text-muted">
          {statusSteps.map((stepMsg, idx) => (
            <li
              key={`${stepMsg}-${idx}`}
              className={
                idx === statusSteps.length - 1 ? 'font-semibold text-fg' : ''
              }
            >
              • {stepMsg}
            </li>
          ))}
        </ul>
      )}
      <button
        type="button"
        onClick={onCancelToManual}
        className="inline-flex h-10 items-center justify-center rounded-xl border border-border bg-surface-2 px-4 text-xs font-bold text-fg active:scale-95"
      >
        Type name instead
      </button>
    </div>
  );
}

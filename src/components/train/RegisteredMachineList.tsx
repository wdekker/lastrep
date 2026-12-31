import { useMemo, useState } from 'react';
import { Camera, Dumbbell, Plus, Search } from 'lucide-react';
import type { Machine, WeightUnit, WorkoutDay } from '../../types/models';

export interface MachineUsageInfo {
  lastUsedMs: number;
  lastWeight?: number;
}

interface RegisteredMachineListProps {
  title: string;
  subtitle?: string;
  machines: Machine[];
  workoutDay: WorkoutDay;
  usageByMachineId: Map<string, MachineUsageInfo>;
  unit: WeightUnit;
  hasGeminiKey: boolean;
  onSelectMachine: (machine: Machine) => void;
  onTakePhoto: () => void;
  onPickGallery: () => void;
  onTypeNew: () => void;
  onOpenSettings: () => void;
}

/**
 * Open Calm Focus list displaying registered machines directly on screen for
 * 1-tap selection, keeping Scan and manual entry quietly available.
 */
export function RegisteredMachineList({
  title,
  subtitle,
  machines,
  workoutDay,
  usageByMachineId,
  unit,
  hasGeminiKey,
  onSelectMachine,
  onTakePhoto,
  onPickGallery,
  onTypeNew,
  onOpenSettings,
}: RegisteredMachineListProps) {
  const [filter, setFilter] = useState<'today' | 'all'>('today');
  const [query, setQuery] = useState('');

  const { todayMachines, otherDayMachines } = useMemo(() => {
    const sortByRecent = (a: Machine, b: Machine) => {
      const aTime = usageByMachineId.get(a.id)?.lastUsedMs ?? 0;
      const bTime = usageByMachineId.get(b.id)?.lastUsedMs ?? 0;
      if (bTime !== aTime) return bTime - aTime;
      return a.name.localeCompare(b.name);
    };

    const today: Machine[] = [];
    const other: Machine[] = [];
    for (const m of machines) {
      if (m.workoutDay === workoutDay || m.workoutDay === 'both') {
        today.push(m);
      } else {
        other.push(m);
      }
    }
    today.sort(sortByRecent);
    other.sort(sortByRecent);
    return { todayMachines: today, otherDayMachines: other };
  }, [machines, workoutDay, usageByMachineId]);

  const showDayToggle = todayMachines.length > 0 && otherDayMachines.length > 0;
  const effectiveFilter = showDayToggle ? filter : 'all';
  const showSearch = machines.length >= 7;

  const visibleMachines = useMemo(() => {
    const base =
      effectiveFilter === 'today'
        ? todayMachines
        : [...todayMachines, ...otherDayMachines];
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return base;
    return base.filter(
      (m) =>
        m.name.toLowerCase().includes(trimmed) ||
        (m.brand?.toLowerCase().includes(trimmed) ?? false),
    );
  }, [effectiveFilter, todayMachines, otherDayMachines, query]);

  return (
    <section className="space-y-3 pt-2">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-lg font-bold tracking-tight text-fg">{title}</h2>
          {subtitle && (
            <p className="mt-0.5 text-xs text-muted">{subtitle}</p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2.5">
          {showDayToggle && (
            <div className="flex items-center gap-2.5 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setFilter('today')}
                className={
                  effectiveFilter === 'today'
                    ? 'text-fg'
                    : 'text-muted hover:text-fg'
                }
              >
                Today ({todayMachines.length})
              </button>
              <button
                type="button"
                onClick={() => setFilter('all')}
                className={
                  effectiveFilter === 'all'
                    ? 'text-fg'
                    : 'text-muted hover:text-fg'
                }
              >
                All ({machines.length})
              </button>
            </div>
          )}
          {hasGeminiKey && (
            <button
              type="button"
              onClick={onTakePhoto}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-accent/12 px-3 text-xs font-semibold text-accent active:scale-95"
            >
              <Camera className="h-3.5 w-3.5" />
              Scan
            </button>
          )}
        </div>
      </div>

      {showSearch && (
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter machines…"
            aria-label="Filter machines"
            className="w-full rounded-full bg-surface py-2.5 pl-10 pr-4 text-xs text-fg placeholder:text-muted/70 focus:outline-none focus:ring-1 focus:ring-accent"
          />
        </div>
      )}

      {visibleMachines.length > 0 ? (
        <div className="divide-y divide-border">
          {visibleMachines.map((m) => {
            const usage = usageByMachineId.get(m.id);
            const metaParts: string[] = [];
            if (m.brand) metaParts.push(m.brand);
            if (m.setupNotes) metaParts.push(m.setupNotes);

            return (
              <button
                key={m.id}
                type="button"
                onClick={() => onSelectMachine(m)}
                className="flex min-h-14 w-full items-center gap-3 py-2.5 text-left transition hover:opacity-90 active:scale-[0.99]"
              >
                {m.photoDataUrl ? (
                  <img
                    src={m.photoDataUrl}
                    alt=""
                    className="h-10 w-10 shrink-0 rounded-xl object-cover"
                  />
                ) : (
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-surface text-muted">
                    <Dumbbell className="h-4 w-4" />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold text-fg">
                    {m.name}
                  </div>
                  {metaParts.length > 0 && (
                    <div className="truncate text-xs text-muted">
                      {metaParts.join(' · ')}
                    </div>
                  )}
                </div>
                {usage?.lastWeight != null && (
                  <span className="shrink-0 font-mono text-xs font-medium tabular-nums text-muted">
                    {usage.lastWeight} {unit}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      ) : (
        <p className="py-6 text-center text-xs text-muted">
          No machines match &ldquo;{query.trim()}&rdquo;.
        </p>
      )}

      {/* Quiet secondary actions */}
      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 border-t border-border pt-3 text-xs font-medium text-muted">
        <button
          type="button"
          onClick={onTypeNew}
          className="inline-flex items-center gap-1 hover:text-fg"
        >
          <Plus className="h-3.5 w-3.5" />
          Type new name
        </button>
        {hasGeminiKey ? (
          <>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={onPickGallery}
              className="hover:text-fg"
            >
              Photo library
            </button>
          </>
        ) : (
          <>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={onOpenSettings}
              className="hover:text-accent"
            >
              Add Gemini key for photo scan
            </button>
          </>
        )}
      </div>
    </section>
  );
}

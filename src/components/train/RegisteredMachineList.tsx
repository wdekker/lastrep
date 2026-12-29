import { useMemo, useState } from 'react';
import {
  Camera,
  ChevronRight,
  Dumbbell,
  ImagePlus,
  KeyRound,
  Plus,
  Search,
} from 'lucide-react';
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
 * Displays registered machines directly on screen for 1-tap selection,
 * prioritizing machines matching the current workout day and most recently used,
 * while keeping photo scan and manual entry 1 tap away.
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
    <section className="space-y-3 rounded-3xl border border-border bg-surface p-4 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-base font-extrabold text-fg">{title}</h2>
          {subtitle && <p className="mt-0.5 text-xs text-muted">{subtitle}</p>}
        </div>
        {showDayToggle && (
          <div className="flex shrink-0 rounded-xl border border-border bg-surface-2 p-0.5 text-[11px] font-bold">
            <button
              type="button"
              onClick={() => setFilter('today')}
              className={`rounded-lg px-2.5 py-1 transition-colors ${
                effectiveFilter === 'today'
                  ? 'bg-accent text-accent-fg'
                  : 'text-muted hover:text-fg'
              }`}
            >
              Today ({todayMachines.length})
            </button>
            <button
              type="button"
              onClick={() => setFilter('all')}
              className={`rounded-lg px-2.5 py-1 transition-colors ${
                effectiveFilter === 'all'
                  ? 'bg-accent text-accent-fg'
                  : 'text-muted hover:text-fg'
              }`}
            >
              All ({machines.length})
            </button>
          </div>
        )}
      </div>

      {showSearch && (
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter machines…"
            aria-label="Filter machines"
            className="w-full rounded-xl border border-border bg-surface-2 py-2 pl-9 pr-3 text-xs text-fg placeholder:text-muted/60 focus:border-accent focus:outline-none"
          />
        </div>
      )}

      {visibleMachines.length > 0 ? (
        <div className="space-y-1.5">
          {visibleMachines.map((m) => {
            const usage = usageByMachineId.get(m.id);
            const metaParts: string[] = [];
            if (usage?.lastWeight != null) {
              metaParts.push(`${usage.lastWeight} ${unit}`);
            }
            if (m.brand) metaParts.push(m.brand);
            if (m.setupNotes) metaParts.push(m.setupNotes);

            return (
              <button
                key={m.id}
                type="button"
                onClick={() => onSelectMachine(m)}
                className="flex min-h-14 w-full items-center gap-3 rounded-2xl border border-border/80 bg-surface-2/60 px-3 py-2 text-left transition hover:border-accent/60 active:scale-[0.99]"
              >
                {m.photoDataUrl ? (
                  <img
                    src={m.photoDataUrl}
                    alt=""
                    className="h-10 w-10 shrink-0 rounded-xl border border-border object-cover"
                  />
                ) : (
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border bg-surface text-accent">
                    <Dumbbell className="h-4 w-4" />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-bold text-fg">
                    {m.name}
                  </div>
                  {metaParts.length > 0 && (
                    <div className="truncate text-[11px] text-muted">
                      {metaParts.join(' · ')}
                    </div>
                  )}
                </div>
                <ChevronRight className="h-4 w-4 shrink-0 text-muted" />
              </button>
            );
          })}
        </div>
      ) : (
        <p className="rounded-2xl border border-dashed border-border px-3 py-4 text-center text-xs text-muted">
          No machines match &ldquo;{query.trim()}&rdquo;.
        </p>
      )}

      {/* Secondary actions: keep camera photo scan & manual entry 1 tap away */}
      <div className="space-y-2 border-t border-border/60 pt-3">
        {hasGeminiKey ? (
          <>
            <button
              type="button"
              onClick={onTakePhoto}
              className="flex h-11 w-full items-center justify-center gap-2 rounded-2xl border border-accent/40 bg-accent/10 text-xs font-extrabold text-accent active:scale-[0.98]"
            >
              <Camera className="h-4 w-4" />
              Take Machine Photo
            </button>
            <div className="flex items-center justify-center gap-3 text-[11px] font-semibold text-muted">
              <button
                type="button"
                onClick={onPickGallery}
                className="inline-flex items-center gap-1 hover:text-fg"
              >
                <ImagePlus className="h-3.5 w-3.5" />
                Photo library
              </button>
              <span>·</span>
              <button
                type="button"
                onClick={onTypeNew}
                className="inline-flex items-center gap-1 hover:text-fg"
              >
                <Plus className="h-3.5 w-3.5" />
                Type new name
              </button>
            </div>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={onTypeNew}
              className="flex h-11 w-full items-center justify-center gap-1.5 rounded-2xl border border-border bg-surface-2 text-xs font-bold text-fg active:scale-[0.98]"
            >
              <Plus className="h-4 w-4 text-accent" />
              Type new machine name
            </button>
            <div className="flex justify-center">
              <button
                type="button"
                onClick={onOpenSettings}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-muted hover:text-accent"
              >
                <KeyRound className="h-3 w-3" />
                Add Gemini key for photo scan
              </button>
            </div>
          </>
        )}
      </div>
    </section>
  );
}

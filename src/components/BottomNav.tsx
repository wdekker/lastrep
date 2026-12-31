import { BarChart3, Dumbbell, Settings } from 'lucide-react';

export type AppTab = 'train' | 'history' | 'settings';

interface BottomNavProps {
  activeTab: AppTab;
  onSelect: (tab: AppTab) => void;
  hasActiveWorkout: boolean;
}

const ITEMS: Array<{
  id: AppTab;
  label: string;
  icon: typeof Dumbbell;
}> = [
  { id: 'train', label: 'Train', icon: Dumbbell },
  { id: 'history', label: 'History', icon: BarChart3 },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export function BottomNav({
  activeTab,
  onSelect,
  hasActiveWorkout,
}: BottomNavProps) {
  return (
    <nav
      aria-label="Primary navigation"
      className="fixed bottom-0 left-0 right-0 z-40 border-t border-border bg-bg/92 backdrop-blur-md pb-safe"
    >
      <div className="mx-auto grid max-w-lg grid-cols-3 px-3 pt-1.5">
        {ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelect(item.id)}
              className={`relative flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-xl px-2 py-1 text-[11px] font-semibold transition-colors ${
                active ? 'text-accent' : 'text-muted hover:text-fg'
              }`}
            >
              <span className="relative">
                <Icon className="h-5 w-5" strokeWidth={active ? 2.25 : 1.75} />
                {item.id === 'train' && hasActiveWorkout && (
                  <span className="absolute -right-1 -top-0.5 h-2 w-2 rounded-full bg-success" />
                )}
              </span>
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}

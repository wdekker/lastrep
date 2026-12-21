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
      className="fixed bottom-0 left-0 right-0 z-40 border-t border-border bg-surface/95 backdrop-blur-md pb-safe"
    >
      <div className="mx-auto grid max-w-lg grid-cols-3 px-2 pt-1.5">
        {ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelect(item.id)}
              className={`relative flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-xl px-2 py-1 text-xs font-semibold transition-colors ${
                active ? 'text-accent' : 'text-muted hover:text-fg'
              }`}
            >
              <span className="relative">
                <Icon className="h-5 w-5" strokeWidth={active ? 2.4 : 1.9} />
                {item.id === 'train' && hasActiveWorkout && (
                  <span className="absolute -right-1.5 -top-1 flex h-2.5 w-2.5">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-success opacity-75" />
                    <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-success" />
                  </span>
                )}
              </span>
              <span>{item.label}</span>
              {active && (
                <span className="mt-0.5 h-0.5 w-8 rounded-full bg-accent" />
              )}
            </button>
          );
        })}
      </div>
    </nav>
  );
}

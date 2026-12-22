import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, createId } from './db/database';
import { ensureInitialData, resetSeedCache } from './db/seed';
import {
  computeSessionStats,
  getWeeklyCoachOverview,
} from './coaching/engine';
import { trackEvent, trackTabView } from './services/analytics';
import { trySilentDriveSync } from './services/googleDriveSync';
import { BottomNav, type AppTab } from './components/BottomNav';
import { ConfirmDialog } from './components/ConfirmDialog';
import { OnboardingModal } from './components/OnboardingModal';
import { TrainPage } from './pages/TrainPage';
import {
  getNextWorkoutDay,
  getSplitConfig,
  type CheckIn,
  type Gym,
  type Machine,
  type UserProfile,
  type WorkoutDay,
  type WorkoutSession,
} from './types/models';

const HistoryPage = lazy(() =>
  import('./pages/HistoryPage').then((m) => ({ default: m.HistoryPage })),
);
const SettingsPage = lazy(() =>
  import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })),
);

const EMPTY_GYMS: Gym[] = [];
const EMPTY_MACHINES: Machine[] = [];
const EMPTY_WORKOUTS: WorkoutSession[] = [];
const EMPTY_CHECKINS: CheckIn[] = [];

export default function App() {
  const [ready, setReady] = useState(false);
  const [initError, setInitError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<AppTab>('train');
  const [confirmCancelWorkoutId, setConfirmCancelWorkoutId] = useState<
    string | null
  >(null);
  const [lastFinishedSummary, setLastFinishedSummary] = useState<{
    workoutDay: WorkoutDay;
    activeDurationSeconds: number;
    totalPauseSeconds: number;
    machinesCount: number;
    workingSets: number;
    avgRestSeconds: number | null;
  } | null>(null);

  const runInit = () => {
    setInitError(null);
    resetSeedCache();
    ensureInitialData()
      .then(() => setReady(true))
      .catch((err) => {
        setInitError(
          err instanceof Error
            ? err.message
            : 'Could not open local IndexedDB storage.',
        );
      });
  };

  useEffect(() => {
    let active = true;
    ensureInitialData()
      .then(() => {
        if (active) setReady(true);
      })
      .catch((err) => {
        if (active) {
          setInitError(
            err instanceof Error
              ? err.message
              : 'Could not open local IndexedDB storage.',
          );
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const profile = useLiveQuery(() => db.profile.get('default'), []);
  const gyms = useLiveQuery(() => db.gyms.toArray(), [], EMPTY_GYMS);
  const machines = useLiveQuery(() => db.machines.toArray(), [], EMPTY_MACHINES);
  const workouts = useLiveQuery(() => db.workouts.toArray(), [], EMPTY_WORKOUTS);
  const checkIns = useLiveQuery(() => db.checkIns.toArray(), [], EMPTY_CHECKINS);

  // Apply theme to <html> and subscribe to live OS changes in 'system' mode
  useEffect(() => {
    const theme = profile?.theme ?? 'dark';
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
      return;
    }
    if (theme === 'light') {
      root.classList.remove('dark');
      return;
    }
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    root.classList.toggle('dark', mq.matches);
    const handler = (event: MediaQueryListEvent) => {
      root.classList.toggle('dark', event.matches);
    };
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, [profile?.theme]);

  const defaultGym = useMemo(
    () => gyms.find((g) => g.isDefault) ?? gyms[0],
    [gyms],
  );

  const activeWorkout = useMemo(
    () => workouts.find((w) => !w.completedAt && !w.deletedAt),
    [workouts],
  );

  const completedWorkouts = useMemo(
    () =>
      workouts
        .filter((w) => Boolean(w.completedAt) && !w.deletedAt)
        .sort(
          (a, b) =>
            new Date(b.completedAt!).getTime() -
            new Date(a.completedAt!).getTime(),
        ),
    [workouts],
  );

  const weeklyOverview = useMemo(() => {
    if (!profile) return null;
    return getWeeklyCoachOverview({
      workouts,
      checkIns,
      machines,
      profile,
    });
  }, [workouts, checkIns, machines, profile]);

  const handleStartTraining = async (
    day: WorkoutDay,
    isDeload: boolean,
    readiness?: WorkoutSession['readiness'],
  ) => {
    if (!defaultGym) return;
    const now = new Date().toISOString();
    const session: WorkoutSession = {
      id: createId('wk'),
      gymId: defaultGym.id,
      workoutDay: day,
      startedAt: now,
      isDeload,
      readiness,
      pauses: [],
      exercises: [],
      updatedAt: now,
    };
    setLastFinishedSummary(null);
    await db.workouts.put(session);
    trackEvent('workout-started');
    setActiveTab('train');
  };

  const handleStopTraining = async (session: WorkoutSession) => {
    const now = new Date().toISOString();
    const cleanedExercises = session.exercises
      .filter((e) => e.sets.length > 0)
      .map((e, idx, arr) =>
        idx === arr.length - 1 && !e.completedAt
          ? {
              ...e,
              completedAt: e.sets[e.sets.length - 1]?.loggedAt ?? now,
            }
          : e,
      );

    if (cleanedExercises.length === 0) {
      setConfirmCancelWorkoutId(session.id);
      return;
    }

    // Close any open pause interval before stopping
    const closedPauses = (session.pauses ?? []).map((p) => {
      if (p.resumedAt) return p;
      const dur = Math.max(
        0,
        Math.round((Date.parse(now) - Date.parse(p.pausedAt)) / 1000),
      );
      return { ...p, resumedAt: now, durationSeconds: dur };
    });

    const draftFinished: WorkoutSession = {
      ...session,
      exercises: cleanedExercises,
      pauses: closedPauses,
      completedAt: now,
      updatedAt: now,
    };
    const stats = computeSessionStats(draftFinished, Date.parse(now));
    const finished: WorkoutSession = {
      ...draftFinished,
      totalPauseSeconds: stats.totalPauseSeconds,
      activeDurationSeconds: stats.activeDurationSeconds,
    };

    const nextDay: WorkoutDay = getNextWorkoutDay(
      profile?.splitType ?? 'upper_lower',
      session.workoutDay,
    );

    await db.transaction(
      'rw',
      [db.workouts, db.profile, db.checkIns],
      async () => {
        await db.workouts.put(finished);
        if (profile) {
          await db.profile.put({
            ...profile,
            nextWorkoutDay: nextDay,
            updatedAt: now,
          });
        }
        await db.checkIns.put({
          id: createId('chk'),
          gymId: session.gymId,
          checkedInAt: now,
          source: 'workout',
          workoutId: session.id,
          updatedAt: now,
        });
      },
    );

    setLastFinishedSummary({
      workoutDay: session.workoutDay,
      activeDurationSeconds: stats.activeDurationSeconds,
      totalPauseSeconds: stats.totalPauseSeconds,
      machinesCount: cleanedExercises.length,
      workingSets: stats.totalWorkingSets,
      avgRestSeconds: stats.avgRestSeconds,
    });
    trackEvent('workout-finished');
    if (profile?.autoSyncDrive) {
      void trySilentDriveSync();
    }
  };

  if (initError) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-bg px-4 text-fg">
        <div className="w-full max-w-sm space-y-3 rounded-3xl border border-danger/40 bg-surface p-5 text-center">
          <h1 className="text-base font-extrabold text-fg">
            Storage Unavailable
          </h1>
          <p className="text-xs text-muted">
            LastRep stores workouts locally in IndexedDB. Private browsing or
            restricted browser storage may be blocking it.
          </p>
          <p className="rounded-xl bg-surface-2 px-3 py-2 font-mono text-[11px] text-danger">
            {initError}
          </p>
          <button
            type="button"
            onClick={runInit}
            className="h-11 w-full rounded-2xl bg-accent text-xs font-bold text-accent-fg"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!ready || !profile || !weeklyOverview) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-bg text-sm text-muted">
        Loading LastRep…
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-bg text-fg">
      <main className="mx-auto min-h-dvh max-w-lg">
        {activeTab === 'train' && (
          <TrainPage
            profile={profile}
            gym={defaultGym}
            machines={machines}
            completedWorkouts={completedWorkouts}
            activeWorkout={activeWorkout}
            overview={weeklyOverview}
            lastFinishedSummary={lastFinishedSummary}
            onDismissSummary={() => setLastFinishedSummary(null)}
            onStartTraining={handleStartTraining}
            onUpdateWorkout={async (updated) => {
              await db.workouts.put(updated);
            }}
            onStopTraining={handleStopTraining}
            onUpsertMachine={async (machine: Machine) => {
              await db.machines.put(machine);
            }}
            onOpenSettings={() => setActiveTab('settings')}
          />
        )}

        {activeTab === 'history' && (
          <Suspense
            fallback={
              <div className="flex min-h-[50dvh] items-center justify-center text-xs text-muted">
                Loading history…
              </div>
            }
          >
            <HistoryPage
              profile={profile}
              machines={machines}
              workouts={workouts}
              checkIns={checkIns}
              overview={weeklyOverview}
              onOpenSettings={() => setActiveTab('settings')}
            />
          </Suspense>
        )}

        {activeTab === 'settings' && (
          <Suspense
            fallback={
              <div className="flex min-h-[50dvh] items-center justify-center text-xs text-muted">
                Loading settings…
              </div>
            }
          >
            <SettingsPage
              profile={profile}
              gym={defaultGym}
              onUpdateProfile={async (patch: Partial<UserProfile>) => {
                await db.profile.put({
                  ...profile,
                  ...patch,
                  updatedAt: new Date().toISOString(),
                });
              }}
              onUpdateGym={async (gymId: string, patch: Partial<Gym>) => {
                const g = await db.gyms.get(gymId);
                if (g) {
                  await db.gyms.put({
                    ...g,
                    ...patch,
                    updatedAt: new Date().toISOString(),
                  });
                }
              }}
            />
          </Suspense>
        )}
      </main>

      <BottomNav
        activeTab={activeTab}
        onSelect={(tab) => {
          setActiveTab(tab);
          trackTabView(tab);
        }}
        hasActiveWorkout={Boolean(activeWorkout)}
      />

      <ConfirmDialog
        open={confirmCancelWorkoutId !== null}
        title="Cancel this training?"
        description="No sets were recorded yet. Canceling will discard this empty session."
        confirmLabel="Cancel Training"
        cancelLabel="Keep Training"
        tone="danger"
        onCancel={() => setConfirmCancelWorkoutId(null)}
        onConfirm={async () => {
          const id = confirmCancelWorkoutId;
          setConfirmCancelWorkoutId(null);
          if (id) {
            await db.workouts.delete(id);
          }
        }}
      />

      {!profile.onboardingCompleted && (
        <OnboardingModal
          profile={profile}
          defaultGymName={defaultGym?.name ?? 'SportCity'}
          onComplete={async (values) => {
            const now = new Date().toISOString();
            const splitFirstDay = getSplitConfig(values.splitType).days[0].id;
            await db.profile.put({
              ...profile,
              displayName: values.displayName,
              unit: values.unit,
              weeklyGoal: values.weeklyGoal,
              splitType: values.splitType,
              nextWorkoutDay: splitFirstDay,
              jointSensitivities: values.jointSensitivities,
              onboardingCompleted: true,
              updatedAt: now,
            });
            if (defaultGym) {
              await db.gyms.put({
                ...defaultGym,
                name: values.gymName,
                updatedAt: now,
              });
            }
          }}
        />
      )}
    </div>
  );
}

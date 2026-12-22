import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, createId } from './db/database';
import { ensureInitialData } from './db/seed';
import {
  computeSessionStats,
  getWeeklyCoachOverview,
} from './coaching/engine';
import { trackEvent, trackTabView } from './services/analytics';
import { BottomNav, type AppTab } from './components/BottomNav';
import { OnboardingModal } from './components/OnboardingModal';
import { TrainPage } from './pages/TrainPage';
import { HistoryPage } from './pages/HistoryPage';
import { SettingsPage } from './pages/SettingsPage';
import type {
  CheckIn,
  Gym,
  Machine,
  UserProfile,
  WorkoutDay,
  WorkoutSession,
} from './types/models';

const EMPTY_GYMS: Gym[] = [];
const EMPTY_MACHINES: Machine[] = [];
const EMPTY_WORKOUTS: WorkoutSession[] = [];
const EMPTY_CHECKINS: CheckIn[] = [];

export default function App() {
  const [ready, setReady] = useState(false);
  const [activeTab, setActiveTab] = useState<AppTab>('train');
  const [lastFinishedSummary, setLastFinishedSummary] = useState<{
    workoutDay: WorkoutDay;
    activeDurationSeconds: number;
    totalPauseSeconds: number;
    machinesCount: number;
    workingSets: number;
    avgRestSeconds: number | null;
  } | null>(null);

  useEffect(() => {
    ensureInitialData().then(() => setReady(true));
  }, []);

  const profile = useLiveQuery(() => db.profile.get('default'), []);
  const gyms = useLiveQuery(() => db.gyms.toArray(), [], EMPTY_GYMS);
  const machines = useLiveQuery(() => db.machines.toArray(), [], EMPTY_MACHINES);
  const workouts = useLiveQuery(() => db.workouts.toArray(), [], EMPTY_WORKOUTS);
  const checkIns = useLiveQuery(() => db.checkIns.toArray(), [], EMPTY_CHECKINS);

  // Apply theme to <html>
  useEffect(() => {
    const theme = profile?.theme ?? 'dark';
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else if (theme === 'light') {
      root.classList.remove('dark');
    } else {
      const prefersDark = window.matchMedia(
        '(prefers-color-scheme: dark)',
      ).matches;
      root.classList.toggle('dark', prefersDark);
    }
  }, [profile?.theme]);

  const defaultGym = useMemo(
    () => gyms.find((g) => g.isDefault) ?? gyms[0],
    [gyms],
  );

  const activeWorkout = useMemo(
    () => workouts.find((w) => !w.completedAt),
    [workouts],
  );

  const completedWorkouts = useMemo(
    () =>
      workouts
        .filter((w) => Boolean(w.completedAt))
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

  const handleStartTraining = async (day: WorkoutDay, isDeload: boolean) => {
    if (!defaultGym) return;
    const now = new Date().toISOString();
    const session: WorkoutSession = {
      id: createId('wk'),
      gymId: defaultGym.id,
      workoutDay: day,
      startedAt: now,
      isDeload,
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
      if (confirm('No sets were recorded yet. Cancel this training?')) {
        await db.workouts.delete(session.id);
      }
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

    const nextDay: WorkoutDay =
      session.workoutDay === 'upper' ? 'lower' : 'upper';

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
  };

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
          <HistoryPage
            profile={profile}
            machines={machines}
            workouts={workouts}
            checkIns={checkIns}
            overview={weeklyOverview}
            onOpenSettings={() => setActiveTab('settings')}
          />
        )}

        {activeTab === 'settings' && (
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

      {!profile.onboardingCompleted && (
        <OnboardingModal
          profile={profile}
          defaultGymName={defaultGym?.name ?? 'SportCity'}
          onComplete={async (values) => {
            const now = new Date().toISOString();
            await db.profile.put({
              ...profile,
              displayName: values.displayName,
              unit: values.unit,
              weeklyGoal: values.weeklyGoal,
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

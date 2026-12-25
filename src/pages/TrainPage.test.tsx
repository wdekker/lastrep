// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { useState } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getWeeklyCoachOverview } from '../coaching/engine';
import { TrainPage } from './TrainPage';
import type { Gym, Machine, UserProfile, WorkoutSession } from '../types/models';

const profile: UserProfile = {
  id: 'default',
  displayName: 'Willem',
  unit: 'kg',
  weeklyGoal: 3,
  splitType: 'upper_lower',
  nextWorkoutDay: 'lower',
  defaultRestSeconds: 90,
  jointSensitivities: [],
  theme: 'dark',
  onboardingCompleted: true,
  createdAt: '2026-10-01T10:00:00.000Z',
  updatedAt: '2026-10-01T10:00:00.000Z',
};

const gym: Gym = {
  id: 'gym_1',
  name: 'SportCity',
  isDefault: true,
  createdAt: '2026-10-01T10:00:00.000Z',
  updatedAt: '2026-10-01T10:00:00.000Z',
};

function makeActiveSession(): WorkoutSession {
  return {
    id: 'wk_active',
    gymId: gym.id,
    workoutDay: 'lower',
    startedAt: '2026-12-22T18:00:00.000Z',
    isDeload: false,
    pauses: [],
    exercises: [],
    updatedAt: '2026-12-22T18:00:00.000Z',
  };
}

function StatefulTrainHarness({
  onOpenSettings = vi.fn(),
  onStopTraining = vi.fn(async () => {}),
}: {
  onOpenSettings?: () => void;
  onStopTraining?: (session: WorkoutSession) => Promise<void>;
}) {
  const [activeWorkout, setActiveWorkout] = useState<WorkoutSession>(
    makeActiveSession(),
  );
  const [machines, setMachines] = useState<Machine[]>([]);

  const overview = getWeeklyCoachOverview({
    workouts: [],
    checkIns: [],
    machines,
    profile,
  });

  return (
    <TrainPage
      profile={profile}
      gym={gym}
      machines={machines}
      completedWorkouts={[]}
      activeWorkout={activeWorkout}
      overview={overview}
      lastFinishedSummary={null}
      onDismissSummary={() => {}}
      onStartTraining={async () => {}}
      onUpdateWorkout={async (updated) => setActiveWorkout(updated)}
      onStopTraining={onStopTraining}
      onUpsertMachine={async (m) =>
        setMachines((prev) => {
          const idx = prev.findIndex((item) => item.id === m.id);
          if (idx === -1) return [...prev, m];
          return prev.map((item) => (item.id === m.id ? m : item));
        })
      }
      onOpenSettings={onOpenSettings}
    />
  );
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('TrainPage', () => {
  it('gates camera capture and prompts Settings when Gemini API key is missing', async () => {
    const user = userEvent.setup();
    const onOpenSettings = vi.fn();

    render(<StatefulTrainHarness onOpenSettings={onOpenSettings} />);

    expect(
      screen.getByText(/Gemini API key needed for photo scan/i),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Take Machine Photo/i }),
    ).not.toBeInTheDocument();

    await user.click(
      screen.getByRole('button', { name: /Add API Key in Settings/i }),
    );
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it('supports the full manual gym loop with set timer, superset switching, and Finish', async () => {
    const user = userEvent.setup();
    const onStopTraining = vi.fn<(session: WorkoutSession) => Promise<void>>(
      async () => {},
    );

    render(<StatefulTrainHarness onStopTraining={onStopTraining} />);

    // Enter first machine manually: Outer Thigh
    await user.click(
      screen.getByRole('button', { name: /Pick \/ type machine name manually/i }),
    );
    await user.type(
      screen.getByPlaceholderText(/type machine name/i),
      'Outer Thigh',
    );
    await user.click(screen.getByRole('button', { name: /^Go$/i }));

    expect(
      await screen.findByRole('heading', { name: 'Outer Thigh' }),
    ).toBeInTheDocument();

    // Expand form cues and verify tailored hip abductor tips appear
    await user.click(
      screen.getByRole('button', { name: /Form cues, AI advice/i }),
    );
    expect(
      screen.getByText(/Press knees outward smoothly/i),
    ).toBeInTheDocument();

    // Start Set 1 timer and finish/record Set 1
    await user.click(
      screen.getByRole('button', { name: /Start Set 1 timer/i }),
    );
    expect(screen.getByText(/Doing Set 1/i)).toBeInTheDocument();

    await user.click(
      screen.getByRole('button', { name: /Finish & Record Set 1/i }),
    );
    expect(await screen.findByText(/#1/)).toBeInTheDocument();
    expect(screen.getByText(/Resting/i)).toBeInTheDocument();

    // Add second machine manually: Glute Extension
    await user.click(
      screen.getByRole('button', { name: /Pick \/ type next machine/i }),
    );
    await user.type(
      screen.getByPlaceholderText(/type machine name/i),
      'Glute Extension',
    );
    await user.click(screen.getByRole('button', { name: /^Go$/i }));

    expect(
      await screen.findByRole('heading', { name: 'Glute Extension' }),
    ).toBeInTheDocument();

    // Rest timer keeps running across machine transitions
    expect(screen.getByText(/Resting/i)).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Start Set 1/i }),
    ).toBeInTheDocument();

    // Superset switch back to Outer Thigh
    await user.click(
      screen.getByRole('button', { name: /Outer Thigh.*1 set.*Switch/i }),
    );
    expect(
      await screen.findByRole('heading', { name: 'Outer Thigh' }),
    ).toBeInTheDocument();

    // Finish session
    await user.click(
      screen.getByRole('button', { name: /Finish and save training/i }),
    );
    expect(onStopTraining).toHaveBeenCalledTimes(1);
    const saved = onStopTraining.mock.calls[0][0];
    expect(saved.exercises.map((e) => e.machineNameSnapshot)).toEqual([
      'Outer Thigh',
      'Glute Extension',
    ]);
  });
});

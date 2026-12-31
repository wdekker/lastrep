// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getWeeklyCoachOverview } from '../coaching/engine';
import * as geminiVision from '../services/geminiVision';
import * as imageUtils from '../services/imageUtils';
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
  initialMachines = [],
  onOpenSettings = vi.fn(),
  onStopTraining = vi.fn(async () => {}),
}: {
  initialMachines?: Machine[];
  onOpenSettings?: () => void;
  onStopTraining?: (session: WorkoutSession) => Promise<void>;
}) {
  const [activeWorkout, setActiveWorkout] = useState<WorkoutSession>(
    makeActiveSession(),
  );
  const [machines, setMachines] = useState<Machine[]>(initialMachines);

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

    // Progressive disclosure: Feel controls start collapsed and expand on tap
    expect(
      screen.queryByRole('button', { name: /^Easy$/i }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Feel: Solid · OK/i }));
    expect(screen.getByRole('button', { name: /^Hard$/i })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Hard$/i }));
    expect(
      screen.getByRole('button', { name: /Feel: Hard · OK/i }),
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

  it('lets the user split a wrong AI match into a separate machine keeping pin weight', async () => {
    const user = userEvent.setup();
    localStorage.setItem('lastrep_gemini_api_key', 'AIzaTestKey123');

    const standingTriceps: Machine = {
      id: 'mach_standing_tri',
      gymId: gym.id,
      name: 'Standing Triceps (TECA)',
      brand: 'TECA',
      workoutDay: 'both',
      muscleGroups: ['triceps'],
      weightType: 'pin_stack',
      weightStep: 5,
      defaultWeight: 45,
      minReps: 10,
      maxReps: 12,
      targetSets: 3,
      formCues: [],
      createdAt: '2026-12-20T10:00:00.000Z',
      updatedAt: '2026-12-20T10:00:00.000Z',
    };

    vi.spyOn(imageUtils, 'prepareScanImages').mockResolvedValueOnce({
      aiDataUrl: 'data:image/jpeg;base64,AAAA',
      thumbDataUrl: 'data:image/jpeg;base64,BBBB',
      width: 640,
      height: 480,
      method: 'bitmap',
    });
    vi.spyOn(geminiVision, 'recognizeMachineFromPhoto').mockResolvedValueOnce({
      matchedMachineId: standingTriceps.id,
      confidence: 'medium',
      reason: 'Matched triceps placard.',
      detectedWeightReading: 15,
      modelUsed: 'gemini-3.5-flash-lite',
      elapsedMs: 1200,
      proposedMachine: {
        name: 'Seated Triceps Extension',
        workoutDay: 'both',
        muscleGroups: ['triceps'],
        weightType: 'pin_stack',
        weightStep: 5,
        suggestedStartWeight: 15,
        minReps: 10,
        maxReps: 12,
        targetSets: 3,
        formCues: ['Keep elbows steady'],
      },
    });
    vi.spyOn(geminiVision, 'fetchFormTipsByName').mockRejectedValueOnce(
      new Error('Skip in test'),
    );

    const onStopTraining = vi.fn<(session: WorkoutSession) => Promise<void>>(
      async () => {},
    );

    const { container } = render(
      <StatefulTrainHarness
        initialMachines={[standingTriceps]}
        onStopTraining={onStopTraining}
      />,
    );

    const fileInput = container.querySelector(
      'input[type="file"][capture="environment"]',
    ) as HTMLInputElement;
    const photo = new File(['fake'], 'machine.jpg', { type: 'image/jpeg' });
    fireEvent.change(fileInput, { target: { files: [photo] } });

    expect(
      await screen.findByRole('heading', { name: 'Standing Triceps (TECA)' }),
    ).toBeInTheDocument();

    const wrongBtn = screen.getByRole('button', { name: /Wrong machine\?/i });
    await user.click(wrongBtn);

    const input = await screen.findByPlaceholderText(/type machine name/i);
    expect(input).toHaveValue('Seated Triceps Extension');

    await user.click(screen.getByRole('button', { name: /^Go$/i }));

    expect(
      await screen.findByRole('heading', { name: 'Seated Triceps Extension' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', {
        name: /Record Set 1 \(15 kg/i,
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/Other Machines This Session/i),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Standing Triceps.*Switch/i }),
    ).not.toBeInTheDocument();
  });

  it('shows registered machines immediately on screen for 1-tap selection without a photo', async () => {
    const user = userEvent.setup();
    localStorage.setItem('lastrep_gemini_api_key', 'AIzaTestKey123');

    const outerThigh: Machine = {
      id: 'mach_outer',
      gymId: gym.id,
      name: 'Outer Thigh',
      brand: 'Precor',
      workoutDay: 'lower',
      muscleGroups: ['glutes'],
      weightType: 'pin_stack',
      weightStep: 5,
      defaultWeight: 35,
      minReps: 12,
      maxReps: 15,
      targetSets: 3,
      formCues: [],
      createdAt: '2026-12-20T10:00:00.000Z',
      updatedAt: '2026-12-20T10:00:00.000Z',
    };
    const gluteExtension: Machine = {
      id: 'mach_glute',
      gymId: gym.id,
      name: 'Glute Extension',
      brand: 'Precor',
      workoutDay: 'lower',
      muscleGroups: ['glutes'],
      weightType: 'pin_stack',
      weightStep: 5,
      defaultWeight: 40,
      minReps: 10,
      maxReps: 12,
      targetSets: 3,
      formCues: [],
      createdAt: '2026-12-20T10:00:00.000Z',
      updatedAt: '2026-12-20T10:00:00.000Z',
    };

    render(
      <StatefulTrainHarness initialMachines={[outerThigh, gluteExtension]} />,
    );

    // Both registered machines appear immediately without opening manual picker
    expect(screen.getByText('Select a machine')).toBeInTheDocument();
    const outerBtn = screen.getByRole('button', { name: /Outer Thigh/i });
    expect(outerBtn).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Glute Extension/i }),
    ).toBeInTheDocument();

    // 1-tap straight into Outer Thigh
    await user.click(outerBtn);
    expect(
      await screen.findByRole('heading', { name: 'Outer Thigh' }),
    ).toBeInTheDocument();

    // Glute Extension stays immediately selectable under Next machine (Outer Thigh excluded)
    expect(screen.getByText('Next machine')).toBeInTheDocument();
    const nextGluteBtn = screen.getByRole('button', {
      name: /Glute Extension/i,
    });
    expect(
      screen.queryByRole('button', { name: /Outer Thigh.*Precor/i }),
    ).not.toBeInTheDocument();

    await user.click(nextGluteBtn);
    expect(
      await screen.findByRole('heading', { name: 'Glute Extension' }),
    ).toBeInTheDocument();
  });
});

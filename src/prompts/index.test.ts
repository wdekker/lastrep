import { describe, expect, it } from 'vitest';
import {
  buildExerciseHistoryAdvicePrompt,
  buildFormTipsByNamePrompt,
  buildGlobalCoachAnalysisPrompt,
  buildRecognizeMachinePrompt,
  renderPrompt,
} from './index';

describe('prompt templates', () => {
  it('substitutes variables literally without interpreting $ tokens', () => {
    expect(renderPrompt('Hello {{name}}!', { name: '$&world' })).toBe(
      'Hello $&world!',
    );
  });

  it('builds the recognize-machine prompt from markdown with all variables injected', () => {
    const prompt = buildRecognizeMachinePrompt({
      unit: 'kg',
      pastMachines: [
        {
          id: 'mach_1',
          name: 'Standing Triceps (TECA)',
          brand: 'TECA',
          weightType: 'pin_stack',
          muscleGroups: ['triceps'],
          setupNotes: 'Red mat',
        },
      ],
    });

    expect(prompt).toContain('Weight unit: kg.');
    expect(prompt).toContain('"name":"Standing Triceps (TECA)"');
    expect(prompt).toContain('"brand":"TECA"');
    expect(prompt).toContain('"weightType":"pin_stack"');
    expect(prompt).toContain('"setupNotes":"Red mat"');
    expect(prompt).toContain('Standing Triceps');
    expect(prompt).toContain('Seated Triceps Extension');
    expect(prompt).toContain('"matchedMachineId": null');
    expect(prompt).not.toMatch(/\{\{\w+\}\}/);
  });

  it('builds the form-tips-by-name prompt from markdown with all variables injected', () => {
    const prompt = buildFormTipsByNamePrompt({
      machineName: 'TECA Triceps',
      workoutDay: 'upper',
      unit: 'lb',
    });

    expect(prompt).toContain('TECA Triceps');
    expect(prompt).toContain('user current day: upper');
    expect(prompt).toContain('unit: lb');
    expect(prompt).not.toMatch(/\{\{\w+\}\}/);
  });

  it('builds the global-coach-analysis prompt from markdown with all variables injected', () => {
    const prompt = buildGlobalCoachAnalysisPrompt({
      profile: { unit: 'kg', weeklyGoal: 3 },
      weeklyOverview: { weeklyStreak: 2, weeklyArmSets: 9 },
      recentWorkouts: [{ date: '2026-12-20', day: 'upper' }],
      machineTrends: [{ name: 'Outer Thigh', latestWeight: 40 }],
    });

    expect(prompt).toContain('"weeklyGoal":3');
    expect(prompt).toContain('"weeklyArmSets":9');
    expect(prompt).toContain('"name":"Outer Thigh"');
    expect(prompt).not.toMatch(/\{\{\w+\}\}/);
  });

  it('builds the exercise-history-advice prompt from markdown with all variables injected', () => {
    const prompt = buildExerciseHistoryAdvicePrompt({
      machine: { name: 'Arm Curl', weightStep: 5 },
      unit: 'kg',
      workoutDay: 'lower',
      jointSensitivities: ['elbow'],
      historySessions: [{ date: '2026-12-18', sets: [{ weight: 15, reps: 12 }] }],
    });

    expect(prompt).toContain('"name":"Arm Curl"');
    expect(prompt).toContain('Today\'s workout day: lower');
    expect(prompt).toContain('["elbow"]');
    expect(prompt).toContain('"weight":15');
    expect(prompt).not.toMatch(/\{\{\w+\}\}/);
  });
});

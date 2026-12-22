import { describe, expect, it } from 'vitest';
import {
  buildFormTipsByNamePrompt,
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
        { id: 'mach_1', name: 'Outer Thigh', muscleGroups: ['glutes'] },
      ],
    });

    expect(prompt).toContain('Weight unit: kg.');
    expect(prompt).toContain('"name":"Outer Thigh"');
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
});

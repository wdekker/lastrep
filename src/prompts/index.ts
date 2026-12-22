import recognizeMachineTemplate from './recognize-machine.md?raw';
import formTipsByNameTemplate from './form-tips-by-name.md?raw';
import type { MuscleGroup, WeightUnit, WorkoutDay } from '../types/models';

export interface PastMachineSummary {
  id: string;
  name: string;
  muscleGroups: MuscleGroup[];
}

export function renderPrompt(
  template: string,
  variables: Record<string, string>,
): string {
  return template
    .replace(/\{\{(\w+)\}\}/g, (_, key: string) => variables[key] ?? '')
    .trim();
}

export function buildRecognizeMachinePrompt(params: {
  unit: WeightUnit;
  pastMachines: PastMachineSummary[];
}): string {
  return renderPrompt(recognizeMachineTemplate, {
    unit: params.unit,
    pastMachinesJson: JSON.stringify(params.pastMachines),
  });
}

export function buildFormTipsByNamePrompt(params: {
  machineName: string;
  workoutDay: WorkoutDay;
  unit: WeightUnit;
}): string {
  return renderPrompt(formTipsByNameTemplate, {
    machineName: params.machineName,
    workoutDay: params.workoutDay,
    unit: params.unit,
  });
}

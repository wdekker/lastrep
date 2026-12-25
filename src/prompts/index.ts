import recognizeMachineTemplate from './recognize-machine.md?raw';
import formTipsByNameTemplate from './form-tips-by-name.md?raw';
import globalCoachAnalysisTemplate from './global-coach-analysis.md?raw';
import exerciseHistoryAdviceTemplate from './exercise-history-advice.md?raw';
import type {
  JointArea,
  MuscleGroup,
  WeightType,
  WeightUnit,
  WorkoutDay,
} from '../types/models';

export interface PastMachineSummary {
  id: string;
  name: string;
  brand?: string;
  weightType?: WeightType;
  muscleGroups: MuscleGroup[];
  setupNotes?: string;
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

export function buildGlobalCoachAnalysisPrompt(params: {
  profile: Record<string, unknown>;
  weeklyOverview: Record<string, unknown>;
  recentWorkouts: Array<Record<string, unknown>>;
  machineTrends: Array<Record<string, unknown>>;
}): string {
  return renderPrompt(globalCoachAnalysisTemplate, {
    profileJson: JSON.stringify(params.profile),
    weeklyOverviewJson: JSON.stringify(params.weeklyOverview),
    recentWorkoutsJson: JSON.stringify(params.recentWorkouts),
    machineTrendsJson: JSON.stringify(params.machineTrends),
  });
}

export function buildExerciseHistoryAdvicePrompt(params: {
  machine: Record<string, unknown>;
  unit: WeightUnit;
  workoutDay: WorkoutDay;
  jointSensitivities: JointArea[];
  historySessions: Array<Record<string, unknown>>;
}): string {
  return renderPrompt(exerciseHistoryAdviceTemplate, {
    machineJson: JSON.stringify(params.machine),
    unit: params.unit,
    workoutDay: params.workoutDay,
    jointSensitivitiesJson: JSON.stringify(params.jointSensitivities),
    historySessionsJson: JSON.stringify(params.historySessions),
  });
}

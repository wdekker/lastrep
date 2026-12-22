export type WeightUnit = 'kg' | 'lb';
export type ThemePreference = 'dark' | 'light' | 'system';
export type WorkoutDay = 'upper' | 'lower';
export type MachineDayTag = 'upper' | 'lower' | 'both';

export type MuscleGroup =
  | 'back'
  | 'chest'
  | 'shoulders'
  | 'biceps'
  | 'triceps'
  | 'forearms'
  | 'quads'
  | 'hamstrings'
  | 'glutes'
  | 'calves'
  | 'core';

export type WeightType =
  | 'pin_stack'
  | 'plate_loaded'
  | 'cable'
  | 'dumbbell'
  | 'bodyweight';

export type EffortLevel = 'easy' | 'solid' | 'near_limit';
export type PainLevel = 'none' | 'mild' | 'sharp';
export type JointArea =
  | 'elbow'
  | 'shoulder'
  | 'knee'
  | 'lower_back'
  | 'wrist'
  | 'hip'
  | 'neck';

export interface UserProfile {
  id: 'default';
  displayName: string;
  unit: WeightUnit;
  weeklyGoal: number;
  nextWorkoutDay: WorkoutDay;
  defaultRestSeconds: number;
  restChimeEnabled?: boolean;
  autoSyncDrive?: boolean;
  jointSensitivities: JointArea[];
  theme: ThemePreference;
  onboardingCompleted: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Gym {
  id: string;
  name: string;
  locationLabel?: string;
  lat?: number;
  lng?: number;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

/**
 * Dynamically discovered gym machine (created when AI recognizes a new machine
 * or user names one manually — never pre-populated from a static list).
 */
export interface Machine {
  id: string;
  gymId: string;
  name: string;
  brand?: string;
  workoutDay: MachineDayTag;
  muscleGroups: MuscleGroup[];
  weightType: WeightType;
  weightStep: number;
  defaultWeight?: number;
  minReps: number;
  maxReps: number;
  targetSets: number;
  setupNotes?: string;
  isUnilateral?: boolean;
  formCues: string[];
  photoDataUrl?: string;
  archived?: boolean;
  deletedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PauseInterval {
  pausedAt: string;
  resumedAt?: string;
  durationSeconds?: number;
}

export interface SetLog {
  id: string;
  setNumber: number;
  isWarmup: boolean;
  weight: number;
  reps: number;
  targetWeight?: number;
  targetReps?: number;
  effort: EffortLevel;
  painLevel: PainLevel;
  painJoint?: JointArea;
  /** Optional timestamp when user tapped "Start Set" to stop the rest timer */
  startedAt?: string;
  /** Measured active duration of this set in seconds (when "Start Set" was tapped) */
  durationSeconds?: number;
  /** Actual measured rest in seconds before this set (since previous set or rest start) */
  actualRestSeconds?: number;
  loggedAt: string;
}

export interface ExerciseLog {
  id: string;
  machineId: string;
  machineNameSnapshot: string;
  identifiedBy?: 'ai' | 'manual';
  startedAt?: string;
  completedAt?: string;
  /** Seconds elapsed between finishing the previous machine and starting this one */
  transitionSecondsFromPrev?: number;
  sets: SetLog[];
  coachSummary?: string;
}

export interface WorkoutSession {
  id: string;
  gymId: string;
  workoutDay: WorkoutDay;
  startedAt: string;
  completedAt?: string;
  isDeload: boolean;
  readiness?: 'fresh' | 'normal' | 'tired';
  pauses?: PauseInterval[];
  totalPauseSeconds?: number;
  activeDurationSeconds?: number;
  exercises: ExerciseLog[];
  notes?: string;
  deletedAt?: string;
  updatedAt: string;
}

export interface CheckIn {
  id: string;
  gymId: string;
  checkedInAt: string;
  source: 'manual' | 'workout' | 'location';
  workoutId?: string;
  deletedAt?: string;
  updatedAt: string;
}

export interface LastRepBackupFile {
  schemaVersion: 1;
  app: 'lastrep' | 'fitboy';
  exportedAt: string;
  updatedAt: string;
  data: {
    profile?: UserProfile;
    gyms: Gym[];
    machines: Machine[];
    workouts: WorkoutSession[];
    checkIns: CheckIn[];
  };
}

export const MUSCLE_GROUP_LABELS: Record<MuscleGroup, string> = {
  back: 'Back',
  chest: 'Chest',
  shoulders: 'Shoulders',
  biceps: 'Biceps',
  triceps: 'Triceps',
  forearms: 'Forearms',
  quads: 'Quads',
  hamstrings: 'Hamstrings',
  glutes: 'Glutes',
  calves: 'Calves',
  core: 'Core',
};

export const WEIGHT_TYPE_LABELS: Record<WeightType, string> = {
  pin_stack: 'Pin Stack',
  plate_loaded: 'Plate Loaded',
  cable: 'Cable',
  dumbbell: 'Dumbbell',
  bodyweight: 'Bodyweight',
};

export const JOINT_AREA_LABELS: Record<JointArea, string> = {
  elbow: 'Elbow',
  shoulder: 'Shoulder',
  knee: 'Knee',
  lower_back: 'Lower Back',
  wrist: 'Wrist',
  hip: 'Hip',
  neck: 'Neck',
};

export const ARM_MUSCLES: MuscleGroup[] = ['biceps', 'triceps', 'forearms'];

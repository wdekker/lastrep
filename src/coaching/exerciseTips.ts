import type {
  MachineDayTag,
  MuscleGroup,
  WeightType,
  WorkoutDay,
} from '../types/models';

export interface InferredMachineMetadata {
  workoutDay: MachineDayTag;
  muscleGroups: MuscleGroup[];
  weightType: WeightType;
  weightStep: number;
  defaultWeight: number;
  minReps: number;
  maxReps: number;
  targetSets: number;
  formCues: string[];
}

interface MovementPatternRule {
  pattern: RegExp;
  meta: InferredMachineMetadata;
}

/**
 * Lightweight movement-pattern matcher used whenever a user enters a machine
 * name manually (offline or when AI photo scan fails), so they still get
 * accurate muscle groups, joint-safe rep bands, and machine-specific form tips.
 */
const MOVEMENT_RULES: MovementPatternRule[] = [
  {
    pattern: /\b(outer\s*thigh|abductor|hip\s*abduction)\b/i,
    meta: {
      workoutDay: 'lower',
      muscleGroups: ['glutes'],
      weightType: 'pin_stack',
      weightStep: 5,
      defaultWeight: 35,
      minReps: 12,
      maxReps: 15,
      targetSets: 3,
      formCues: [
        'Sit tall with lower back steady against the pad',
        'Press knees outward smoothly and pause 1 second at peak squeeze',
        'Control the return without letting the stack slam',
      ],
    },
  },
  {
    pattern: /\b(inner\s*thigh|adductor|hip\s*adduction)\b/i,
    meta: {
      workoutDay: 'lower',
      muscleGroups: ['quads', 'glutes'],
      weightType: 'pin_stack',
      weightStep: 5,
      defaultWeight: 35,
      minReps: 12,
      maxReps: 15,
      targetSets: 3,
      formCues: [
        'Choose a comfortable start width — avoid forcing a deep groin stretch',
        'Squeeze thighs together smoothly and hold 1 second',
        'Progress gradually to prevent inner-thigh strains',
      ],
    },
  },
  {
    pattern: /\b(glute|kickback|hip\s*thrust|glute\s*extension)\b/i,
    meta: {
      workoutDay: 'lower',
      muscleGroups: ['glutes', 'hamstrings'],
      weightType: 'pin_stack',
      weightStep: 5,
      defaultWeight: 30,
      minReps: 10,
      maxReps: 15,
      targetSets: 3,
      formCues: [
        'Brace your core so your lower back stays neutral (no arching at the top)',
        'Drive steadily through the heel and squeeze the glute for 1 second',
        'Match reps evenly on both left and right legs',
      ],
    },
  },
  {
    pattern: /\b(tricep|triceps|pushdown|dip|skull\s*crusher)\b/i,
    meta: {
      workoutDay: 'both',
      muscleGroups: ['triceps'],
      weightType: 'pin_stack',
      weightStep: 5,
      defaultWeight: 20,
      minReps: 10,
      maxReps: 15,
      targetSets: 3,
      formCues: [
        'Keep elbows tucked close to your ribs and shoulders depressed away from ears',
        'Press smoothly to just shy of hard elbow lockout',
        'Control the return to ~90° elbow bend to protect tricep tendons',
      ],
    },
  },
  {
    pattern: /\b(arm\s*curl|bicep|biceps|preacher|hammer\s*curl|curl)\b/i,
    meta: {
      workoutDay: 'both',
      muscleGroups: ['biceps', 'forearms'],
      weightType: 'pin_stack',
      weightStep: 5,
      defaultWeight: 15,
      minReps: 10,
      maxReps: 15,
      targetSets: 3,
      formCues: [
        'Keep upper arms pinned and wrists neutral (do not bend wrists inward)',
        'Avoid snapping elbows straight at the bottom of the rep',
        'Lower under 2-second control without leaning back',
      ],
    },
  },
  {
    pattern: /\b(chest\s*press|bench\s*press|incline\s*press|pec|chest\s*fly)\b/i,
    meta: {
      workoutDay: 'upper',
      muscleGroups: ['chest', 'triceps', 'shoulders'],
      weightType: 'pin_stack',
      weightStep: 5,
      defaultWeight: 35,
      minReps: 8,
      maxReps: 12,
      targetSets: 3,
      formCues: [
        'Align handles with mid-chest and pin shoulder blades gently into the pad',
        'Keep elbows angled ~45° from your torso to protect front shoulders',
        'Stop just short of locking elbows out hard',
      ],
    },
  },
  {
    pattern: /\b(lat\s*pulldown|pulldown|pull[\s-]*up|chin[\s-]*up)\b/i,
    meta: {
      workoutDay: 'upper',
      muscleGroups: ['back', 'biceps'],
      weightType: 'pin_stack',
      weightStep: 5,
      defaultWeight: 40,
      minReps: 8,
      maxReps: 12,
      targetSets: 3,
      formCues: [
        'Anchor thighs firmly under the pad and stay tall without swinging back',
        'Drive elbows down toward your hips rather than pulling with wrists',
        'Control a full overhead stretch on the return',
      ],
    },
  },
  {
    pattern: /\b(row|seated\s*row|low\s*row|t[\s-]*bar)\b/i,
    meta: {
      workoutDay: 'upper',
      muscleGroups: ['back', 'biceps'],
      weightType: 'pin_stack',
      weightStep: 5,
      defaultWeight: 35,
      minReps: 8,
      maxReps: 12,
      targetSets: 3,
      formCues: [
        'Keep chest upright and lower back neutral (no torso rocking)',
        'Pull elbows back and squeeze shoulder blades together for 1 second',
        'Let shoulders glide forward smoothly on the return',
      ],
    },
  },
  {
    pattern: /\b(shoulder|overhead\s*press|deltoid|lateral\s*raise|rear\s*delt|face\s*pull)\b/i,
    meta: {
      workoutDay: 'upper',
      muscleGroups: ['shoulders', 'triceps'],
      weightType: 'pin_stack',
      weightStep: 2.5,
      defaultWeight: 20,
      minReps: 10,
      maxReps: 14,
      targetSets: 3,
      formCues: [
        'Keep elbows slightly forward (~30° scapular plane) for joint comfort',
        'Keep ribs tucked and avoid shrugging traps toward your ears',
        'Use smooth, controlled reps — shoulder tendons dislike sudden jerks',
      ],
    },
  },
  {
    pattern: /\b(leg\s*press|squat|hack\s*squat|lunge)\b/i,
    meta: {
      workoutDay: 'lower',
      muscleGroups: ['quads', 'glutes', 'hamstrings'],
      weightType: 'pin_stack',
      weightStep: 5,
      defaultWeight: 60,
      minReps: 8,
      maxReps: 12,
      targetSets: 3,
      formCues: [
        'Keep lower back and tailbone planted firmly against the pad throughout',
        'Track knees directly in line with your middle toes',
        'Never snap knees into full lockout at the top',
      ],
    },
  },
  {
    pattern: /\b(leg\s*extension|quad)\b/i,
    meta: {
      workoutDay: 'lower',
      muscleGroups: ['quads'],
      weightType: 'pin_stack',
      weightStep: 5,
      defaultWeight: 35,
      minReps: 10,
      maxReps: 15,
      targetSets: 3,
      formCues: [
        'Align your knee joint directly with the machine pivot dot',
        'Place shin pad just above shoelaces and lift smoothly without kicking',
        'Lower slowly over 2 seconds to keep knees comfortable',
      ],
    },
  },
  {
    pattern: /\b(leg\s*curl|hamstring|rdl|romanian)\b/i,
    meta: {
      workoutDay: 'lower',
      muscleGroups: ['hamstrings'],
      weightType: 'pin_stack',
      weightStep: 5,
      defaultWeight: 35,
      minReps: 10,
      maxReps: 15,
      targetSets: 3,
      formCues: [
        'Anchor hips/thighs snugly so your lower back stays still',
        'Align knees with the pivot point and curl smoothly',
        'Control the lengthening phase slowly to protect hamstring tendons',
      ],
    },
  },
  {
    pattern: /\b(calf|calves)\b/i,
    meta: {
      workoutDay: 'lower',
      muscleGroups: ['calves'],
      weightType: 'pin_stack',
      weightStep: 5,
      defaultWeight: 35,
      minReps: 12,
      maxReps: 16,
      targetSets: 3,
      formCues: [
        'Pause 1–2 seconds at the bottom stretch — avoid bouncing',
        'Drive straight up through the ball of your big toe',
        'Keep knees softly unlocked, never hyperextended',
      ],
    },
  },
  {
    pattern: /\b(ab|abs|crunch|core|torso|rotation|plank|back\s*extension)\b/i,
    meta: {
      workoutDay: 'both',
      muscleGroups: ['core'],
      weightType: 'pin_stack',
      weightStep: 2.5,
      defaultWeight: 20,
      minReps: 12,
      maxReps: 15,
      targetSets: 3,
      formCues: [
        'Exhale during effort and move slowly through a comfortable range',
        'Avoid yanking your neck or twisting sharply under heavy load',
        'Focus on steady trunk control over chasing heavy weight',
      ],
    },
  },
];

export function inferMachineMetadataFromName(
  machineName: string,
  fallbackDay: WorkoutDay,
): InferredMachineMetadata {
  const cleaned = machineName.trim();
  for (const rule of MOVEMENT_RULES) {
    if (rule.pattern.test(cleaned)) {
      return {
        ...rule.meta,
        muscleGroups: [...rule.meta.muscleGroups],
        formCues: [...rule.meta.formCues],
      };
    }
  }

  return {
    workoutDay: fallbackDay,
    muscleGroups:
      fallbackDay === 'upper' || fallbackDay === 'push' || fallbackDay === 'pull'
        ? ['chest', 'back', 'shoulders']
        : fallbackDay === 'full'
          ? ['quads', 'back', 'chest']
          : ['quads', 'hamstrings', 'glutes'],
    weightType: 'pin_stack',
    weightStep: 5,
    defaultWeight: 25,
    minReps: 8,
    maxReps: 12,
    targetSets: 3,
    formCues: [
      `Adjust seat and pads on ${cleaned || 'this station'} so your joint lines up with the pivot`,
      'Control a steady 2-second lowering phase without bouncing the stack',
      'Stop the set early if you feel sharp joint pain rather than muscle fatigue',
    ],
  };
}

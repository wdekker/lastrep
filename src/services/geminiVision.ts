import type {
  Machine,
  MachineDayTag,
  MuscleGroup,
  WeightType,
  WeightUnit,
} from '../types/models';
import { stripDataUrlPrefix } from './imageUtils';

const GEMINI_KEY_STORAGE = 'lastrep_gemini_api_key';
const LEGACY_GEMINI_KEY_STORAGE = 'fitboy_gemini_api_key';
// Always prefer the latest Gemini Flash model, automatically falling back across
// fast/high-capacity Flash variants on 404 (retired) or 503/429 (temporary high demand).
const GEMINI_MODELS = [
  'gemini-flash-latest',
  'gemini-3.6-flash',
  'gemini-3.5-flash-lite',
  'gemini-flash-lite-latest',
] as const;

const FALLBACK_STATUSES = new Set([404, 429, 500, 503]);

export function getStoredGeminiApiKey(): string {
  if (typeof localStorage === 'undefined') return '';
  return (
    localStorage.getItem(GEMINI_KEY_STORAGE) ??
    localStorage.getItem(LEGACY_GEMINI_KEY_STORAGE) ??
    ''
  );
}

export function setStoredGeminiApiKey(key: string): void {
  if (typeof localStorage === 'undefined') return;
  const trimmed = key.trim();
  if (!trimmed) {
    localStorage.removeItem(GEMINI_KEY_STORAGE);
  } else {
    localStorage.setItem(GEMINI_KEY_STORAGE, trimmed);
  }
}

export interface MachineRecognitionResult {
  matchedMachineId: string | null;
  confidence: 'high' | 'medium' | 'low';
  reason: string;
  detectedWeightReading?: number | null;
  proposedMachine: {
    name: string;
    brand?: string;
    workoutDay: MachineDayTag;
    muscleGroups: MuscleGroup[];
    weightType: WeightType;
    weightStep: number;
    suggestedStartWeight: number;
    minReps: number;
    maxReps: number;
    targetSets: number;
    formCues: string[];
  };
}

const VALID_MUSCLES: MuscleGroup[] = [
  'back',
  'chest',
  'shoulders',
  'biceps',
  'triceps',
  'forearms',
  'quads',
  'hamstrings',
  'glutes',
  'calves',
  'core',
];

const VALID_WEIGHT_TYPES: WeightType[] = [
  'pin_stack',
  'plate_loaded',
  'cable',
  'dumbbell',
  'bodyweight',
];

const VALID_DAYS: MachineDayTag[] = ['upper', 'lower', 'both'];

export async function recognizeMachineFromPhoto(
  imageDataUrl: string,
  pastMachines: Machine[],
  apiKey: string,
  unit: WeightUnit = 'kg',
): Promise<MachineRecognitionResult> {
  if (!apiKey.trim()) {
    throw new Error('No Gemini API key configured.');
  }

  const { mimeType, base64 } = stripDataUrlPrefix(imageDataUrl);

  const knownMachineNames = pastMachines
    .filter((m) => !m.archived)
    .map((m) => ({
      id: m.id,
      name: m.name,
      muscleGroups: m.muscleGroups,
    }));

  const prompt = [
    'You are an expert strength coach and gym equipment identifier.',
    'Analyze this photo of a gym machine, exercise placard, or weight station.',
    'CRITICAL RULE FOR CONSISTENCY:',
    'Below is the list of machine names the user has ALREADY used in past workouts.',
    'If this photo shows one of those past machines, you MUST select it by setting matchedMachineId to its exact id and keeping its exact name.',
    'Only create a NEW machine name (with matchedMachineId: null) if this is genuinely a machine not in the past list.',
    'User split: Upper = back, chest, shoulders, arms; Lower = legs, arms (arm machines can use workoutDay "both").',
    `Weight unit: ${unit}. Provide a conservative, injury-safe suggestedStartWeight in ${unit} for a beginner-to-intermediate lifter if this is a brand-new machine.`,
    'If you can clearly see the pin weight on a weight stack in the photo, set detectedWeightReading to that number, otherwise null.',
    'Valid muscleGroups ONLY from: back, chest, shoulders, biceps, triceps, forearms, quads, hamstrings, glutes, calves, core.',
    'Valid weightType ONLY from: pin_stack, plate_loaded, cable, dumbbell, bodyweight.',
    `Past machine names from user history: ${JSON.stringify(knownMachineNames)}`,
    'Return ONLY valid JSON with this exact shape:',
    JSON.stringify({
      matchedMachineId: 'string or null',
      confidence: 'high | medium | low',
      reason: 'Short 1-sentence explanation of what machine you identified',
      detectedWeightReading: 'number or null',
      proposedMachine: {
        name: 'Clean machine name (e.g. Seated Chest Press, Lat Pulldown, Horizontal Leg Press)',
        brand: 'Optional brand if visible on machine',
        workoutDay: 'upper | lower | both',
        muscleGroups: ['chest'],
        weightType: 'pin_stack',
        weightStep: 5,
        suggestedStartWeight: 25,
        minReps: 8,
        maxReps: 12,
        targetSets: 3,
        formCues: ['Short safety cue 1', 'Short safety cue 2'],
      },
    }),
  ].join('\n');

  const requestBody = JSON.stringify({
    contents: [
      {
        parts: [
          { text: prompt },
          {
            inline_data: {
              mime_type: mimeType,
              data: base64,
            },
          },
        ],
      },
    ],
    generationConfig: {
      temperature: 0.15,
      responseMimeType: 'application/json',
    },
  });

  let response: Response | null = null;
  let lastErrorText = '';
  let lastStatus = 0;

  for (const model of GEMINI_MODELS) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey.trim())}`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: requestBody,
    });

    if (res.ok) {
      response = res;
      break;
    }

    lastStatus = res.status;
    lastErrorText = await res.text().catch(() => '');

    // Fall back to the next Flash model on unavailable/overloaded responses
    if (!FALLBACK_STATUSES.has(res.status)) {
      break;
    }
  }

  if (!response) {
    if (lastStatus === 503) {
      throw new Error(
        'Gemini is experiencing temporary high demand across Flash models. Tap Retry in a few seconds, or pick/type the machine name below.',
      );
    }
    throw new Error(
      `Gemini API error (${lastStatus}): ${lastErrorText.slice(0, 220) || 'Request failed'}`,
    );
  }

  const payload = (await response.json()) as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string }> };
    }>;
  };

  const rawText = payload.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) {
    throw new Error('Gemini returned an empty response.');
  }

  const cleaned = rawText
    .replace(/^```json\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();

  const parsed = JSON.parse(cleaned) as Partial<MachineRecognitionResult>;
  const p = parsed.proposedMachine;

  const validMatchedId =
    parsed.matchedMachineId &&
    pastMachines.some((m) => m.id === parsed.matchedMachineId)
      ? parsed.matchedMachineId
      : null;

  const muscles = Array.isArray(p?.muscleGroups)
    ? p.muscleGroups.filter((m): m is MuscleGroup =>
        VALID_MUSCLES.includes(m as MuscleGroup),
      )
    : [];

  return {
    matchedMachineId: validMatchedId,
    confidence:
      parsed.confidence === 'high' ||
      parsed.confidence === 'medium' ||
      parsed.confidence === 'low'
        ? parsed.confidence
        : 'medium',
    reason: parsed.reason || 'Identified machine from photo.',
    detectedWeightReading:
      typeof parsed.detectedWeightReading === 'number' &&
      Number.isFinite(parsed.detectedWeightReading)
        ? parsed.detectedWeightReading
        : null,
    proposedMachine: {
      name: p?.name?.trim() || 'Gym Machine',
      brand: p?.brand?.trim() || undefined,
      workoutDay: VALID_DAYS.includes(p?.workoutDay as MachineDayTag)
        ? (p!.workoutDay as MachineDayTag)
        : 'upper',
      muscleGroups: muscles.length > 0 ? muscles : ['chest'],
      weightType: VALID_WEIGHT_TYPES.includes(p?.weightType as WeightType)
        ? (p!.weightType as WeightType)
        : 'pin_stack',
      weightStep:
        typeof p?.weightStep === 'number' && p.weightStep > 0
          ? p.weightStep
          : 2.5,
      suggestedStartWeight:
        typeof p?.suggestedStartWeight === 'number' &&
        p.suggestedStartWeight >= 0
          ? p.suggestedStartWeight
          : 20,
      minReps:
        typeof p?.minReps === 'number' && p.minReps >= 4 ? p.minReps : 8,
      maxReps:
        typeof p?.maxReps === 'number' && p.maxReps >= 6 ? p.maxReps : 12,
      targetSets:
        typeof p?.targetSets === 'number' && p.targetSets >= 1
          ? Math.min(p.targetSets, 5)
          : 3,
      formCues:
        Array.isArray(p?.formCues) && p.formCues.length > 0
          ? p.formCues.slice(0, 3).map(String)
          : [
              'Align joint with the machine pivot and brace core',
              'Control a smooth 2-second lowering phase',
              'Stop immediately if you feel sharp joint pain',
            ],
    },
  };
}

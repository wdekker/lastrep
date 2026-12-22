import type {
  Machine,
  MachineDayTag,
  MuscleGroup,
  WeightType,
  WeightUnit,
  WorkoutDay,
} from '../types/models';
import { logDiagnostic } from './diagnostics';
import { stripDataUrlPrefix } from './imageUtils';

const GEMINI_KEY_STORAGE = 'lastrep_gemini_api_key';
const LEGACY_GEMINI_KEY_STORAGE = 'fitboy_gemini_api_key';

// Fastest, highest-availability Flash-Lite models first to keep gym scans snappy
// and avoid 503 demand spikes on heavier default-thinking models.
const GEMINI_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-flash-lite-latest',
  'gemini-flash-latest',
] as const;

const FALLBACK_STATUSES = new Set([404, 429, 500, 503]);
const VISION_ATTEMPT_TIMEOUT_MS = 12_000;
const TIPS_ATTEMPT_TIMEOUT_MS = 8_000;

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
  modelUsed: string;
  elapsedMs: number;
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

export interface RecognizeOptions {
  onStatus?: (message: string) => void;
  signal?: AbortSignal;
}

export interface FormTipsResult {
  workoutDay: MachineDayTag;
  muscleGroups: MuscleGroup[];
  weightStep: number;
  minReps: number;
  maxReps: number;
  formCues: string[];
  modelUsed: string;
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

function buildAttemptController(
  timeoutMs: number,
  externalSignal?: AbortSignal,
): {
  controller: AbortController;
  didTimeout: () => boolean;
  cleanup: () => void;
} {
  const controller = new AbortController();
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  return {
    controller,
    didTimeout: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    },
  };
}

function buildGenerationConfig(useMinimalThinking: boolean) {
  return useMinimalThinking
    ? {
        temperature: 0.15,
        responseMimeType: 'application/json',
        thinkingConfig: { thinking_level: 'minimal' },
      }
    : {
        temperature: 0.15,
        responseMimeType: 'application/json',
      };
}

function extractResponseText(payload: unknown): string {
  const typed = payload as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string; thought?: boolean }> };
    }>;
  };
  const parts = typed.candidates?.[0]?.content?.parts ?? [];
  const nonThought = parts.find((part) => !part.thought && part.text);
  const raw = nonThought?.text ?? parts.find((part) => part.text)?.text;
  if (!raw) {
    throw new Error('Gemini returned an empty response.');
  }
  return raw
    .replace(/^```json\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
}

export async function recognizeMachineFromPhoto(
  imageDataUrl: string,
  pastMachines: Machine[],
  apiKey: string,
  unit: WeightUnit = 'kg',
  options?: RecognizeOptions,
): Promise<MachineRecognitionResult> {
  const trimmedKey = apiKey.trim();
  if (!trimmedKey) {
    throw new Error('No Gemini API key configured.');
  }

  const startAllMs = Date.now();
  const { mimeType, base64 } = stripDataUrlPrefix(imageDataUrl);
  const approxKb = Math.round((base64.length * 0.75) / 1024);

  const knownMachineNames = pastMachines
    .filter((m) => !m.archived)
    .map((m) => ({
      id: m.id,
      name: m.name,
      muscleGroups: m.muscleGroups,
    }));

  logDiagnostic('vision', 'info', 'Starting machine photo scan', {
    imageKb: approxKb,
    mimeType,
    pastMachines: knownMachineNames.length,
    unit,
  });

  const prompt = [
    'You are an expert strength coach and commercial gym equipment identifier.',
    'STEP 1 — READ PLACARD TEXT FIRST: Look closely for any printed name, number, or brand label on the top shroud, sticker, or instruction placard (for example: Precor "Outer Thigh", "Glute Extension", TECA Switching "5 ARM CURL", "6 TRICEPS", Matrix, Technogym, Life Fitness).',
    'STEP 2 — MATCH EXISTING HISTORY: Below are machine names the user has ALREADY used. If the photo matches one of them, set matchedMachineId to its exact id and keep its exact name. Otherwise set matchedMachineId to null.',
    'STEP 3 — READ WEIGHT PIN: If you can clearly see the selected pin on a weight stack, set detectedWeightReading to that number, otherwise null.',
    `Weight unit: ${unit}. Split: Upper = back, chest, shoulders, arms; Lower = legs, arms (arm isolation machines use workoutDay "both").`,
    'Valid muscleGroups ONLY from: back, chest, shoulders, biceps, triceps, forearms, quads, hamstrings, glutes, calves, core.',
    'Valid weightType ONLY from: pin_stack, plate_loaded, cable, dumbbell, bodyweight.',
    'Include 2-3 specific, injury-safe formCues tailored to this exact machine.',
    `Past machine names: ${JSON.stringify(knownMachineNames)}`,
    'Return ONLY valid JSON with this exact shape:',
    JSON.stringify({
      matchedMachineId: 'string or null',
      confidence: 'high | medium | low',
      reason: 'Short 1-sentence explanation citing placard text or key visual cue',
      detectedWeightReading: 'number or null',
      proposedMachine: {
        name: 'Clean machine name (e.g. Outer Thigh, Glute Extension, Arm Curl, Triceps)',
        brand: 'Optional brand if visible (e.g. Precor, TECA, Matrix)',
        workoutDay: 'upper | lower | both',
        muscleGroups: ['chest'],
        weightType: 'pin_stack',
        weightStep: 5,
        suggestedStartWeight: 25,
        minReps: 8,
        maxReps: 12,
        targetSets: 3,
        formCues: ['Specific cue 1', 'Specific cue 2', 'Specific cue 3'],
      },
    }),
  ].join('\n');

  const contents = [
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
  ];

  let response: Response | null = null;
  let modelUsed = '';
  let lastErrorText = '';
  let lastStatus = 0;
  let lastTimedOut = false;

  for (const model of GEMINI_MODELS) {
    if (options?.signal?.aborted) {
      logDiagnostic('vision', 'info', 'Scan canceled by user');
      throw new Error('Scan canceled.');
    }

    let attemptSucceeded = false;

    for (const useMinimalThinking of [true, false]) {
      const attemptStart = Date.now();
      options?.onStatus?.(
        useMinimalThinking
          ? `Calling ${model} (${approxKb} KB)…`
          : `Retrying ${model} without thinkingConfig…`,
      );

      const attempt = buildAttemptController(
        VISION_ATTEMPT_TIMEOUT_MS,
        options?.signal,
      );

      try {
        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(trimmedKey)}`;
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents,
            generationConfig: buildGenerationConfig(useMinimalThinking),
          }),
          signal: attempt.controller.signal,
        });

        const attemptMs = Date.now() - attemptStart;

        if (res.ok) {
          response = res;
          modelUsed = model;
          attemptSucceeded = true;
          logDiagnostic('vision', 'info', 'Model responded OK', {
            model,
            status: res.status,
            elapsedMs: attemptMs,
            minimalThinking: useMinimalThinking,
          });
          break;
        }

        lastStatus = res.status;
        lastTimedOut = false;
        lastErrorText = await res.text().catch(() => '');

        logDiagnostic('vision', 'warn', 'Model returned non-OK status', {
          model,
          status: res.status,
          elapsedMs: attemptMs,
          minimalThinking: useMinimalThinking,
          error: lastErrorText.slice(0, 140),
        });

        // If the model rejects thinkingConfig with HTTP 400, retry this model once without it
        if (
          useMinimalThinking &&
          res.status === 400 &&
          /thinking/i.test(lastErrorText)
        ) {
          continue;
        }

        if (FALLBACK_STATUSES.has(res.status)) {
          const nextIdx = GEMINI_MODELS.indexOf(model) + 1;
          const nextModel = GEMINI_MODELS[nextIdx];
          if (nextModel) {
            options?.onStatus?.(
              `${model} returned ${res.status} — trying ${nextModel}…`,
            );
          }
          break;
        }

        // Fatal error (e.g., 401/403 bad key) — stop trying other models
        break;
      } catch (err) {
        const attemptMs = Date.now() - attemptStart;
        if (options?.signal?.aborted) {
          logDiagnostic('vision', 'info', 'Scan canceled by user during fetch', {
            model,
            elapsedMs: attemptMs,
          });
          throw new Error('Scan canceled.', { cause: err });
        }

        if (attempt.didTimeout()) {
          lastStatus = 408;
          lastTimedOut = true;
          lastErrorText = `Timed out after ${VISION_ATTEMPT_TIMEOUT_MS / 1000}s`;
          logDiagnostic('vision', 'warn', 'Model request timed out', {
            model,
            timeoutMs: VISION_ATTEMPT_TIMEOUT_MS,
            elapsedMs: attemptMs,
          });
          const nextIdx = GEMINI_MODELS.indexOf(model) + 1;
          const nextModel = GEMINI_MODELS[nextIdx];
          if (nextModel) {
            options?.onStatus?.(
              `${model} timed out (${VISION_ATTEMPT_TIMEOUT_MS / 1000}s) — trying ${nextModel}…`,
            );
          }
          break;
        }

        lastStatus = 0;
        lastTimedOut = false;
        lastErrorText =
          err instanceof Error ? err.message : 'Network error';
        logDiagnostic('vision', 'error', 'Network error calling model', {
          model,
          elapsedMs: attemptMs,
          error: lastErrorText.slice(0, 140),
        });
        break;
      } finally {
        attempt.cleanup();
      }
    }

    if (attemptSucceeded) break;
    if (lastStatus !== 0 && !lastTimedOut && !FALLBACK_STATUSES.has(lastStatus)) {
      break;
    }
  }

  if (!response) {
    const totalMs = Date.now() - startAllMs;
    logDiagnostic('vision', 'error', 'All vision model attempts failed', {
      lastStatus,
      timedOut: lastTimedOut,
      totalMs,
      error: lastErrorText.slice(0, 140),
    });
    if (lastTimedOut) {
      throw new Error(
        `Photo scan timed out after ${Math.round(totalMs / 1000)}s. Check gym signal, tap Retry, or type the machine name below.`,
      );
    }
    if (lastStatus === 503) {
      throw new Error(
        'Gemini is experiencing temporary high demand across Flash models. Tap Retry in a few seconds, or type the machine name below.',
      );
    }
    throw new Error(
      `Gemini API error (${lastStatus || 'network'}): ${lastErrorText.slice(0, 200) || 'Request failed'}`,
    );
  }

  options?.onStatus?.('Reading AI response…');
  const payload = await response.json();
  const rawText = extractResponseText(payload);

  const parsed = JSON.parse(rawText) as Partial<MachineRecognitionResult>;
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

  const totalElapsedMs = Date.now() - startAllMs;
  const result: MachineRecognitionResult = {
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
    modelUsed,
    elapsedMs: totalElapsedMs,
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
              `Align your joint with the pivot on ${p?.name?.trim() || 'this machine'}`,
              'Control a smooth 2-second lowering phase',
              'Stop immediately if you feel sharp joint pain',
            ],
    },
  };

  logDiagnostic('vision', 'info', 'Machine scan completed', {
    modelUsed,
    elapsedMs: totalElapsedMs,
    matchedExisting: Boolean(validMatchedId),
    machineName: validMatchedId
      ? pastMachines.find((m) => m.id === validMatchedId)?.name
      : result.proposedMachine.name,
    confidence: result.confidence,
    detectedPin: result.detectedWeightReading ?? null,
  });

  return result;
}

/**
 * Fast text-only lookup to enrich a manually entered machine name with
 * machine-specific form cues and target muscles (never blocks workout flow).
 */
export async function fetchFormTipsByName(
  machineName: string,
  workoutDay: WorkoutDay,
  apiKey: string,
  unit: WeightUnit = 'kg',
): Promise<FormTipsResult> {
  const trimmedKey = apiKey.trim();
  if (!trimmedKey) {
    throw new Error('No Gemini API key configured.');
  }

  const startMs = Date.now();
  const prompt = [
    `Give concise, injury-safe gym setup and form tips for the machine "${machineName}" (user current day: ${workoutDay}, unit: ${unit}).`,
    'Valid muscleGroups ONLY from: back, chest, shoulders, biceps, triceps, forearms, quads, hamstrings, glutes, calves, core.',
    'Upper = back, chest, shoulders, arms; Lower = legs, arms (arm isolation machines use "both").',
    'Return ONLY valid JSON with shape:',
    JSON.stringify({
      workoutDay: 'upper | lower | both',
      muscleGroups: ['glutes'],
      weightStep: 5,
      minReps: 10,
      maxReps: 15,
      formCues: ['Specific cue 1', 'Specific cue 2', 'Specific cue 3'],
    }),
  ].join('\n');

  let lastErr = '';
  for (const model of GEMINI_MODELS) {
    for (const useMinimalThinking of [true, false]) {
      const attempt = buildAttemptController(TIPS_ATTEMPT_TIMEOUT_MS);
      try {
        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(trimmedKey)}`;
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: buildGenerationConfig(useMinimalThinking),
          }),
          signal: attempt.controller.signal,
        });

        if (res.ok) {
          const payload = await res.json();
          const cleaned = extractResponseText(payload);
          const parsed = JSON.parse(cleaned) as Partial<FormTipsResult>;
          const muscles = Array.isArray(parsed.muscleGroups)
            ? parsed.muscleGroups.filter((m): m is MuscleGroup =>
                VALID_MUSCLES.includes(m as MuscleGroup),
              )
            : [];
          const cues = Array.isArray(parsed.formCues)
            ? parsed.formCues.map(String).filter(Boolean).slice(0, 3)
            : [];
          if (cues.length === 0) {
            throw new Error('No form cues returned.');
          }
          logDiagnostic('vision', 'info', 'Fetched AI form tips by name', {
            machineName,
            model,
            elapsedMs: Date.now() - startMs,
          });
          return {
            workoutDay: VALID_DAYS.includes(parsed.workoutDay as MachineDayTag)
              ? (parsed.workoutDay as MachineDayTag)
              : workoutDay,
            muscleGroups: muscles.length > 0 ? muscles : ['core'],
            weightStep:
              typeof parsed.weightStep === 'number' && parsed.weightStep > 0
                ? parsed.weightStep
                : 5,
            minReps:
              typeof parsed.minReps === 'number' && parsed.minReps >= 4
                ? parsed.minReps
                : 8,
            maxReps:
              typeof parsed.maxReps === 'number' && parsed.maxReps >= 6
                ? parsed.maxReps
                : 12,
            formCues: cues,
            modelUsed: model,
          };
        }

        lastErr = await res.text().catch(() => '');
        if (
          useMinimalThinking &&
          res.status === 400 &&
          /thinking/i.test(lastErr)
        ) {
          continue;
        }
        break;
      } catch (err) {
        lastErr = err instanceof Error ? err.message : 'Request failed';
        break;
      } finally {
        attempt.cleanup();
      }
    }
  }

  logDiagnostic('vision', 'warn', 'AI form tips lookup failed', {
    machineName,
    elapsedMs: Date.now() - startMs,
    error: lastErr.slice(0, 140),
  });
  throw new Error(`Could not fetch AI tips: ${lastErr.slice(0, 120)}`);
}

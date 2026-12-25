import type {
  Machine,
  MachineDayTag,
  MuscleGroup,
  WeightType,
  WeightUnit,
  WorkoutDay,
} from '../types/models';
import {
  buildFormTipsByNamePrompt,
  buildRecognizeMachinePrompt,
} from '../prompts';
import { logDiagnostic } from './diagnostics';
import { stripDataUrlPrefix } from './imageUtils';

const GEMINI_KEY_STORAGE = 'lastrep_gemini_api_key';
const LEGACY_GEMINI_KEY_STORAGE = 'fitboy_gemini_api_key';
const GEMINI_KEY_VERIFIED_STORAGE = 'lastrep_gemini_key_verified_at';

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

export function isGeminiApiKeyVerified(): boolean {
  if (typeof localStorage === 'undefined') return false;
  return Boolean(
    getStoredGeminiApiKey().trim() &&
      localStorage.getItem(GEMINI_KEY_VERIFIED_STORAGE),
  );
}

export function setStoredGeminiApiKey(key: string, verified = false): void {
  if (typeof localStorage === 'undefined') return;
  const trimmed = key.trim();
  if (!trimmed) {
    localStorage.removeItem(GEMINI_KEY_STORAGE);
    localStorage.removeItem(LEGACY_GEMINI_KEY_STORAGE);
    localStorage.removeItem(GEMINI_KEY_VERIFIED_STORAGE);
  } else {
    localStorage.setItem(GEMINI_KEY_STORAGE, trimmed);
    if (verified) {
      localStorage.setItem(
        GEMINI_KEY_VERIFIED_STORAGE,
        new Date().toISOString(),
      );
    } else {
      localStorage.removeItem(GEMINI_KEY_VERIFIED_STORAGE);
    }
  }
}

export type KeyValidationResult =
  | { ok: true; flashModelCount: number }
  | { ok: false; error: string };

/**
 * Validates a Gemini API key with a lightweight zero-token GET /v1beta/models
 * call before saving it locally. Never logs the key itself.
 */
export async function validateGeminiApiKey(
  apiKey: string,
): Promise<KeyValidationResult> {
  const trimmed = apiKey.trim();
  if (!trimmed) {
    return { ok: false, error: 'Please paste a Gemini API key first.' };
  }
  if (/\s/.test(trimmed)) {
    return {
      ok: false,
      error: 'API key cannot contain spaces or line breaks.',
    };
  }

  const startMs = Date.now();
  const attempt = buildAttemptController(8_000);

  try {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(trimmed)}`;
    const res = await fetch(endpoint, {
      method: 'GET',
      signal: attempt.controller.signal,
    });

    if (res.ok) {
      const payload = (await res.json()) as {
        models?: Array<{ name?: string }>;
      };
      const models = Array.isArray(payload.models) ? payload.models : [];
      const flashModelCount = models.filter((m) =>
        /gemini.*flash/i.test(m.name ?? ''),
      ).length;
      logDiagnostic('vision', 'info', 'Gemini API key validated OK', {
        status: res.status,
        flashModelCount,
        elapsedMs: Date.now() - startMs,
      });
      return { ok: true, flashModelCount };
    }

    const errText = await res.text().catch(() => '');
    let detail = '';
    try {
      const parsed = JSON.parse(errText) as { error?: { message?: string } };
      detail = parsed.error?.message ?? '';
    } catch {
      detail = errText.slice(0, 120);
    }

    logDiagnostic('vision', 'warn', 'Gemini API key validation failed', {
      status: res.status,
      elapsedMs: Date.now() - startMs,
      error: detail.slice(0, 140),
    });

    if (res.status === 400 || res.status === 401 || res.status === 403) {
      return {
        ok: false,
        error:
          'Invalid Gemini API key. Check that you copied the full key from Google AI Studio.',
      };
    }

    return {
      ok: false,
      error: `Google AI Studio returned HTTP ${res.status}. ${detail ? detail.slice(0, 120) : 'Please try again.'}`,
    };
  } catch (err) {
    const timedOut = attempt.didTimeout();
    logDiagnostic('vision', 'warn', 'Gemini API key validation network error', {
      timedOut,
      elapsedMs: Date.now() - startMs,
      error: err instanceof Error ? err.message.slice(0, 140) : 'Network error',
    });
    return {
      ok: false,
      error: timedOut
        ? 'Validation timed out. Check your internet connection and try again.'
        : 'Could not reach Google AI Studio to validate your key (check internet connection).',
    };
  } finally {
    attempt.cleanup();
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

const VALID_DAYS: MachineDayTag[] = [
  'upper',
  'lower',
  'push',
  'pull',
  'legs',
  'full',
  'both',
];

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
    .filter((m) => !m.archived && !m.deletedAt)
    .map((m) => ({
      id: m.id,
      name: m.name,
      ...(m.brand ? { brand: m.brand } : {}),
      ...(m.weightType ? { weightType: m.weightType } : {}),
      muscleGroups: m.muscleGroups,
      ...(m.setupNotes ? { setupNotes: m.setupNotes } : {}),
    }));

  logDiagnostic('vision', 'info', 'Starting machine photo scan', {
    imageKb: approxKb,
    mimeType,
    pastMachines: knownMachineNames.length,
    unit,
  });

  const prompt = buildRecognizeMachinePrompt({
    unit,
    pastMachines: knownMachineNames,
  });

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
 * Shared text-only JSON Gemini runner reusing our fast Flash-Lite model order,
 * minimal thinking config, per-attempt timeout, and diagnostic logging.
 */
export async function callGeminiJsonText(params: {
  prompt: string;
  apiKey: string;
  category: 'vision' | 'workout';
  label: string;
  timeoutMs?: number;
}): Promise<{ text: string; modelUsed: string; elapsedMs: number }> {
  const trimmedKey = params.apiKey.trim();
  if (!trimmedKey) {
    throw new Error('No Gemini API key configured.');
  }

  const timeoutMs = params.timeoutMs ?? TIPS_ATTEMPT_TIMEOUT_MS;
  const startAllMs = Date.now();
  let lastStatus = 0;
  let lastTimedOut = false;
  let lastErr = '';

  for (const model of GEMINI_MODELS) {
    for (const useMinimalThinking of [true, false]) {
      const attemptStart = Date.now();
      const attempt = buildAttemptController(timeoutMs);
      try {
        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(trimmedKey)}`;
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: params.prompt }] }],
            generationConfig: buildGenerationConfig(useMinimalThinking),
          }),
          signal: attempt.controller.signal,
        });

        if (res.ok) {
          const payload = await res.json();
          const text = extractResponseText(payload);
          const elapsedMs = Date.now() - startAllMs;
          logDiagnostic(params.category, 'info', `${params.label} succeeded`, {
            model,
            elapsedMs,
          });
          return { text, modelUsed: model, elapsedMs };
        }

        lastStatus = res.status;
        lastTimedOut = false;
        lastErr = await res.text().catch(() => '');

        logDiagnostic(params.category, 'warn', `${params.label} non-OK status`, {
          model,
          status: res.status,
          elapsedMs: Date.now() - attemptStart,
          error: lastErr.slice(0, 140),
        });

        if (
          useMinimalThinking &&
          res.status === 400 &&
          /thinking/i.test(lastErr)
        ) {
          continue;
        }
        break;
      } catch (err) {
        lastTimedOut = attempt.didTimeout();
        lastStatus = lastTimedOut ? 408 : 0;
        lastErr = lastTimedOut
          ? `Timed out after ${Math.round(timeoutMs / 1000)}s`
          : err instanceof Error
            ? err.message
            : 'Request failed';
        logDiagnostic(params.category, 'warn', `${params.label} attempt error`, {
          model,
          timedOut: lastTimedOut,
          elapsedMs: Date.now() - attemptStart,
          error: lastErr.slice(0, 140),
        });
        break;
      } finally {
        attempt.cleanup();
      }
    }

    if (lastStatus !== 0 && !lastTimedOut && !FALLBACK_STATUSES.has(lastStatus)) {
      break;
    }
  }

  logDiagnostic(params.category, 'error', `${params.label} failed`, {
    lastStatus,
    timedOut: lastTimedOut,
    elapsedMs: Date.now() - startAllMs,
    error: lastErr.slice(0, 140),
  });
  if (lastTimedOut) {
    throw new Error(`${params.label} timed out. Please try again.`);
  }
  if (lastStatus === 503) {
    throw new Error(
      'Gemini is experiencing temporary high demand. Please try again in a few seconds.',
    );
  }
  throw new Error(
    `${params.label} failed (${lastStatus || 'network'}): ${lastErr.slice(0, 140)}`,
  );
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
  const prompt = buildFormTipsByNamePrompt({
    machineName,
    workoutDay,
    unit,
  });

  const { text, modelUsed } = await callGeminiJsonText({
    prompt,
    apiKey,
    category: 'vision',
    label: `AI form tips (${machineName})`,
    timeoutMs: TIPS_ATTEMPT_TIMEOUT_MS,
  });

  const parsed = JSON.parse(text) as Partial<FormTipsResult>;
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
    modelUsed,
  };
}

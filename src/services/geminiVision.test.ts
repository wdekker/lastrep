import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Machine } from '../types/models';
import { recognizeMachineFromPhoto, validateGeminiApiKey } from './geminiVision';

describe('validateGeminiApiKey', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('rejects empty or whitespace-containing keys without calling fetch', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    expect(await validateGeminiApiKey('')).toEqual({
      ok: false,
      error: 'Please paste a Gemini API key first.',
    });
    expect(await validateGeminiApiKey('AIza bad key')).toEqual({
      ok: false,
      error: 'API key cannot contain spaces or line breaks.',
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('returns ok with flashModelCount on HTTP 200', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          models: [
            { name: 'models/gemini-3.5-flash-lite' },
            { name: 'models/gemini-flash-latest' },
            { name: 'models/text-embedding-004' },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const res = await validateGeminiApiKey('AIzaFakeValidKey123');
    expect(res).toEqual({ ok: true, flashModelCount: 2 });
  });

  it('returns a clear error on HTTP 400 / 403 invalid key', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: { message: 'API key not valid. Please pass a valid API key.' },
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const res = await validateGeminiApiKey('AIzaBadKey');
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toContain('Invalid Gemini API key');
    }
  });

  it('returns a network error message when fetch throws', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(
      new TypeError('Failed to fetch'),
    );

    const res = await validateGeminiApiKey('AIzaOfflineTest');
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toContain('Could not reach Google AI Studio');
    }
  });
});

describe('recognizeMachineFromPhoto', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('sends brand and weightType for active machines and excludes archived/deleted ones', async () => {
    const baseMachine: Machine = {
      id: 'mach_active',
      gymId: 'gym_1',
      name: 'Standing Triceps (TECA)',
      brand: 'TECA',
      workoutDay: 'both',
      muscleGroups: ['triceps'],
      weightType: 'pin_stack',
      weightStep: 5,
      defaultWeight: 30,
      minReps: 10,
      maxReps: 12,
      targetSets: 3,
      setupNotes: 'Red floor mat',
      formCues: [],
      createdAt: '2026-12-20T10:00:00.000Z',
      updatedAt: '2026-12-20T10:00:00.000Z',
    };
    const archivedMachine: Machine = {
      ...baseMachine,
      id: 'mach_archived',
      name: 'Archived Triceps',
      archived: true,
    };
    const deletedMachine: Machine = {
      ...baseMachine,
      id: 'mach_deleted',
      name: 'Deleted Triceps',
      deletedAt: '2026-12-21T10:00:00.000Z',
    };

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      matchedMachineId: null,
                      confidence: 'high',
                      reason: 'Different seated extension mechanism.',
                      detectedWeightReading: 15,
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
                        formCues: ['Keep elbows tucked'],
                      },
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const res = await recognizeMachineFromPhoto(
      'data:image/jpeg;base64,AAAA',
      [baseMachine, archivedMachine, deletedMachine],
      'AIzaTestKey123',
      'kg',
    );

    expect(res.matchedMachineId).toBeNull();
    expect(res.proposedMachine.name).toBe('Seated Triceps Extension');

    const body = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body)) as {
      contents: Array<{ parts: Array<{ text?: string }> }>;
    };
    const promptText = body.contents[0].parts[0].text ?? '';
    expect(promptText).toContain('"brand":"TECA"');
    expect(promptText).toContain('"weightType":"pin_stack"');
    expect(promptText).toContain('"setupNotes":"Red floor mat"');
    expect(promptText).not.toContain('Archived Triceps');
    expect(promptText).not.toContain('Deleted Triceps');
  });
});

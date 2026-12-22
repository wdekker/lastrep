import { afterEach, describe, expect, it, vi } from 'vitest';
import { validateGeminiApiKey } from './geminiVision';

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

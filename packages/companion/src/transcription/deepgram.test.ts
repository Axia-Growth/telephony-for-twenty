import { describe, expect, it } from 'vitest';

import { createDeepgramTranscriber, deepgramText } from './deepgram.js';

describe('deepgram transcriber', () => {
  it('posts audio with Token auth and labels dual-channel utterances', async () => {
    let seen: { url: string; init: RequestInit } | null = null;
    const fetchImpl = (async (url: string, init: RequestInit) => {
      seen = { url, init };
      return new Response(
        JSON.stringify({
          results: {
            utterances: [
              { channel: 1, start: 2, transcript: 'Hi, who is this?' },
              { channel: 0, start: 0.5, transcript: 'Hello there.' },
            ],
          },
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;
    const t = createDeepgramTranscriber({ apiKey: 'test-key', fetchImpl });
    const out = await t.transcribe({ bytes: new Uint8Array([1]), contentType: 'audio/mpeg' });
    expect(out.text).toBe('Rep: Hello there.\nLead: Hi, who is this?');
    expect(seen!.url).toContain('model=nova-3');
    expect(seen!.url).toContain('smart_format=true');
    expect((seen!.init.headers as Record<string, string>).Authorization).toBe('Token test-key');
  });

  it('throws on a non-2xx response', async () => {
    const fetchImpl = (async () => new Response('nope', { status: 401 })) as unknown as typeof fetch;
    const t = createDeepgramTranscriber({ apiKey: 'k', fetchImpl });
    await expect(t.transcribe({ bytes: new Uint8Array(), contentType: 'audio/wav' })).rejects.toThrow('HTTP 401');
  });

  it('reads single-channel transcripts', () => {
    expect(deepgramText({ results: { channels: [{ alternatives: [{ transcript: ' Call me back. ' }] }] } }, { multichannel: false })).toBe(
      'Call me back.',
    );
  });
});

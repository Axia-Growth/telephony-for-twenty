/**
 * Deepgram speech-to-text (pre-recorded audio API).
 * Docs: https://developers.deepgram.com/reference/listen-file
 */

import type { Transcriber } from '../recordings/types.js';

export const DEEPGRAM_LISTEN_URL = 'https://api.deepgram.com/v1/listen';

interface DeepgramResponse {
  results?: {
    channels?: Array<{ alternatives?: Array<{ transcript?: string }> }>;
    utterances?: Array<{ channel?: number; transcript?: string; start?: number }>;
  };
}

/**
 * Turn a Deepgram response into plain text. Dual-channel call recordings
 * (multichannel) come back as utterances; label channel 0 as the rep and
 * channel 1 as the lead.
 */
export function deepgramText(body: DeepgramResponse, opts: { multichannel: boolean }): string {
  const utterances = body.results?.utterances ?? [];
  if (opts.multichannel && utterances.length > 0) {
    return utterances
      .filter((u) => (u.transcript ?? '').trim())
      .sort((a, b) => (a.start ?? 0) - (b.start ?? 0))
      .map((u) => `${u.channel === 1 ? 'Lead' : 'Rep'}: ${u.transcript!.trim()}`)
      .join('\n');
  }
  return (body.results?.channels ?? [])
    .map((c) => c.alternatives?.[0]?.transcript?.trim() ?? '')
    .filter(Boolean)
    .join('\n');
}

export function createDeepgramTranscriber(opts: {
  apiKey: string;
  model?: string;
  multichannel?: boolean;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Transcriber {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const multichannel = opts.multichannel ?? true;
  return {
    name: 'deepgram',
    async transcribe(audio) {
      const params = new URLSearchParams({ model: opts.model ?? 'nova-3', smart_format: 'true', punctuate: 'true' });
      if (multichannel) {
        params.set('multichannel', 'true');
        params.set('utterances', 'true');
      }
      const res = await fetchImpl(`${DEEPGRAM_LISTEN_URL}?${params}`, {
        method: 'POST',
        headers: { Authorization: `Token ${opts.apiKey}`, 'Content-Type': audio.contentType || 'audio/mpeg' },
        body: Buffer.from(audio.bytes),
        signal: AbortSignal.timeout(opts.timeoutMs ?? 120_000),
      });
      if (!res.ok) throw new Error(`Deepgram returned HTTP ${res.status}`);
      return { text: deepgramText((await res.json()) as DeepgramResponse, { multichannel }) };
    },
  };
}

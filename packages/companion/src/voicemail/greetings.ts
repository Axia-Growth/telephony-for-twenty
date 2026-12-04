/**
 * Voicemail greetings: each member can record their own greeting in the
 * standby page. It is stored in the RecordingStore and played to callers who
 * reach voicemail (through a short-lived signed URL the provider fetches).
 * Without one, the default greeting is spoken.
 */

import type { VoicemailGreeting } from '../domain/types.js';
import type { RecordingStore } from '../recordings/types.js';
import type { Store } from '../store/types.js';

export const GREETING_MIN_SECONDS = 1;
export const GREETING_MAX_SECONDS = 60;
export const GREETING_MAX_BYTES = 4 * 1024 * 1024;
/** Lifetime of the signed greeting URL handed to the provider. */
export const GREETING_URL_TTL_SECS = 600;

export type WavCheck =
  | { ok: true; durationSeconds: number; sampleRate: number; channels: number }
  | { ok: false; error: 'not_wav' | 'unsupported_wav' | 'too_short' | 'too_long' };

/**
 * Accept only what the standby page records and providers can play:
 * RIFF/WAVE, PCM 16-bit, 1–2 channels, 8–48 kHz, 1–60 s. Walks the chunks
 * instead of assuming a 44-byte header.
 */
export function inspectWav(bytes: Uint8Array): WavCheck {
  if (bytes.byteLength < 44) return { ok: false, error: 'not_wav' };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (off: number) => String.fromCharCode(bytes[off], bytes[off + 1], bytes[off + 2], bytes[off + 3]);
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return { ok: false, error: 'not_wav' };
  let off = 12;
  let fmt: { format: number; channels: number; sampleRate: number; bits: number } | null = null;
  let dataBytes: number | null = null;
  while (off + 8 <= bytes.byteLength) {
    const id = tag(off);
    const size = view.getUint32(off + 4, true);
    const body = off + 8;
    if (id === 'fmt ' && size >= 16 && body + 16 <= bytes.byteLength) {
      fmt = {
        format: view.getUint16(body, true),
        channels: view.getUint16(body + 2, true),
        sampleRate: view.getUint32(body + 4, true),
        bits: view.getUint16(body + 14, true),
      };
    } else if (id === 'data') {
      dataBytes = Math.min(size, bytes.byteLength - body);
      break;
    }
    off = body + size + (size % 2);
  }
  if (!fmt || dataBytes == null) return { ok: false, error: 'not_wav' };
  if (fmt.format !== 1 || fmt.bits !== 16) return { ok: false, error: 'unsupported_wav' };
  if (fmt.channels < 1 || fmt.channels > 2 || fmt.sampleRate < 8000 || fmt.sampleRate > 48000) return { ok: false, error: 'unsupported_wav' };
  const durationSeconds = dataBytes / (fmt.sampleRate * fmt.channels * 2);
  if (durationSeconds < GREETING_MIN_SECONDS) return { ok: false, error: 'too_short' };
  if (durationSeconds > GREETING_MAX_SECONDS + 0.5) return { ok: false, error: 'too_long' };
  return { ok: true, durationSeconds: Math.round(durationSeconds * 100) / 100, sampleRate: fmt.sampleRate, channels: fmt.channels };
}

/** Opaque, URL-safe key for a member's greeting audio. */
export function greetingKey(memberId: string): string {
  return `greetings/${Buffer.from(memberId).toString('base64url')}.wav`;
}

export interface GreetingDeps {
  store: Store;
  recordings: RecordingStore;
  now?: () => Date;
}

export async function getGreeting(memberId: string, deps: GreetingDeps): Promise<VoicemailGreeting | null> {
  return deps.store.greetings.get(memberId);
}

export async function putGreeting(
  memberId: string,
  bytes: Uint8Array,
  deps: GreetingDeps,
): Promise<{ ok: true; greeting: VoicemailGreeting } | { ok: false; status: number; error: string }> {
  if (bytes.byteLength > GREETING_MAX_BYTES) return { ok: false, status: 413, error: 'too_large' };
  const check = inspectWav(bytes);
  if (!check.ok) return { ok: false, status: 400, error: check.error };
  const key = greetingKey(memberId);
  await deps.recordings.put(key, bytes, 'audio/wav');
  const greeting = await deps.store.greetings.put({
    memberId,
    audioKey: key,
    durationSeconds: check.durationSeconds,
    contentType: 'audio/wav',
    updatedAt: (deps.now?.() ?? new Date()).toISOString(),
  });
  return { ok: true, greeting };
}

export async function deleteGreeting(memberId: string, deps: GreetingDeps): Promise<void> {
  const existing = await deps.store.greetings.get(memberId);
  await deps.store.greetings.remove(memberId);
  if (existing) await deps.recordings.delete(existing.audioKey).catch(() => undefined);
}

/** Build a 16-bit PCM mono WAV (tests and fixtures). */
export function makeWav(seconds: number, sampleRate = 8000): Uint8Array {
  const dataBytes = Math.round(seconds * sampleRate) * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataBytes, 40);
  return new Uint8Array(buf);
}

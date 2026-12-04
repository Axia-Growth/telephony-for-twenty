/**
 * Where call recordings, voicemails and voicemail greetings are kept.
 * v0.1 ships a local-filesystem store (src/recordings/fs-store.ts). An
 * S3-compatible store is on the roadmap; implement this interface to add one.
 *
 * Audio is never served from a public bucket: the companion serves it through
 * short-lived HMAC-signed URLs (src/recordings/signed-url.ts).
 */
export interface RecordingStore {
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  get(key: string): Promise<{ bytes: Uint8Array; contentType: string } | null>;
  delete(key: string): Promise<void>;
}

/** Speech-to-text for recordings and voicemails. v0.1 ships Deepgram. */
export interface Transcriber {
  readonly name: string;
  transcribe(audio: { bytes: Uint8Array; contentType: string }): Promise<{ text: string }>;
}

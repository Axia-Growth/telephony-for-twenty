import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { createFsRecordingStore } from './fs-store.js';
import { signedUrl, verifySignedPath } from './signed-url.js';

const secret = 's'.repeat(40);

describe('signed audio URLs', () => {
  it('verifies its own signature until expiry', () => {
    const url = new URL(signedUrl('https://phone.example.com/', '/api/recordings/abc', { secret, ttlSecs: 60, now: () => 0 }));
    expect(url.pathname).toBe('/api/recordings/abc');
    const exp = url.searchParams.get('exp');
    const sig = url.searchParams.get('sig');
    expect(verifySignedPath('/api/recordings/abc', exp, sig, { secret, now: () => 30_000 })).toBe(true);
    expect(verifySignedPath('/api/recordings/abc', exp, sig, { secret, now: () => 61_000 })).toBe(false);
    expect(verifySignedPath('/api/recordings/other', exp, sig, { secret, now: () => 30_000 })).toBe(false);
    expect(verifySignedPath('/api/recordings/abc', exp, 'bad', { secret, now: () => 30_000 })).toBe(false);
  });
});

describe('filesystem recording store', () => {
  let dir = '';
  afterAll(async () => dir && rm(dir, { recursive: true, force: true }));

  it('stores, reads and deletes audio; rejects path traversal', async () => {
    dir = await mkdtemp(path.join(os.homedir(), '.rec-test-'));
    const store = createFsRecordingStore(dir);
    await store.put('calls/a.mp3', new Uint8Array([1, 2, 3]), 'audio/mpeg');
    const got = await store.get('calls/a.mp3');
    expect(got?.contentType).toBe('audio/mpeg');
    expect([...(got?.bytes ?? [])]).toEqual([1, 2, 3]);
    await store.delete('calls/a.mp3');
    expect(await store.get('calls/a.mp3')).toBeNull();
    await expect(store.put('../escape', new Uint8Array(), 'x')).rejects.toThrow();
    await expect(store.get('/etc/passwd')).rejects.toThrow();
  });
});

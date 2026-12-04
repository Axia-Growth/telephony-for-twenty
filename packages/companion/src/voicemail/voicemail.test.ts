import { describe, expect, it } from 'vitest';

import { createMemoryRecordingStore } from '../recordings/fs-store.js';
import { createMemoryStore } from '../store/memory.js';
import { createFakeTwenty } from '../test-support/fakes.js';
import { makeLine, newCall } from '../test-support/fixtures.js';
import { deleteGreeting, getGreeting, inspectWav, makeWav, putGreeting } from './greetings.js';
import { listVoicemails, markHeard, ownVoicemail } from './inbox.js';

describe('greetings', () => {
  it('inspects WAV files', () => {
    expect(inspectWav(makeWav(5))).toMatchObject({ ok: true, durationSeconds: 5, sampleRate: 8000, channels: 1 });
    expect(inspectWav(makeWav(0.5))).toEqual({ ok: false, error: 'too_short' });
    expect(inspectWav(makeWav(61))).toEqual({ ok: false, error: 'too_long' });
    expect(inspectWav(new Uint8Array(100))).toEqual({ ok: false, error: 'not_wav' });
  });

  it('stores, replaces and deletes a member greeting', async () => {
    const deps = { store: createMemoryStore(), recordings: createMemoryRecordingStore() };
    const r = await putGreeting('m1', makeWav(3), deps);
    expect(r.ok).toBe(true);
    expect((await getGreeting('m1', deps))?.durationSeconds).toBe(3);
    expect(deps.recordings.items.size).toBe(1);
    expect(await putGreeting('m1', new Uint8Array(10), deps)).toMatchObject({ ok: false, status: 400 });
    await deleteGreeting('m1', deps);
    expect(await getGreeting('m1', deps)).toBeNull();
    expect(deps.recordings.items.size).toBe(0);
  });
});

describe('voicemail inbox', () => {
  it('lists only the member own voicemails and marks them heard', async () => {
    const mine = makeLine();
    const theirs = makeLine({ id: '00000000-0000-4000-8000-000000000002', memberId: 'member-2', number: '+15555550110' });
    const store = createMemoryStore({ lines: [mine, theirs] });
    const vm = await store.calls.create(newCall({ direction: 'inbound', isVoicemail: true, state: 'ended', startedAt: new Date().toISOString(), personId: 'p1', recordingKey: 'voicemails/a.mp3' }));
    const other = await store.calls.create(newCall({ lineId: theirs.id, direction: 'inbound', isVoicemail: true, state: 'ended', startedAt: new Date().toISOString() }));
    const twenty = createFakeTwenty([{ id: 'p1', name: 'Pat Lee', phones: [], timeZone: null, city: null, companyName: null }]);
    const deps = { store, twenty };
    const list = await listVoicemails('member-1', deps);
    expect(list?.items.map((i) => i.id)).toEqual([vm.id]);
    expect(list?.items[0]).toMatchObject({ personName: 'Pat Lee', heard: false, hasAudio: true });
    expect(list?.unheard).toBe(1);
    expect(await ownVoicemail('member-1', other.id, deps)).toBeNull();
    expect(await markHeard('member-1', other.id, deps)).toBe(false);
    expect(await markHeard('member-1', vm.id, deps)).toBe(true);
    expect((await listVoicemails('member-1', deps))?.unheard).toBe(0);
    expect(await listVoicemails('nobody', deps)).toBeNull();
  });
});

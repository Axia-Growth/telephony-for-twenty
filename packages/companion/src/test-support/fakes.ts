/** Fake Twenty client, compliance and call deps for tests. */

import type { CallDeps } from '../calls/service.js';
import type { CallingHoursDecision, DoNotContactCheck, DoNotContactDecision } from '../compliance/types.js';
import { silentLogger } from '../log.js';
import { createMemoryRecordingStore } from '../recordings/fs-store.js';
import { createMemoryStore, type MemoryStore } from '../store/memory.js';
import type { TwentyClient, TwentyPerson } from '../twenty/types.js';
import { createFakeProvider, type FakeProvider } from './fake-provider.js';
import { makeLine } from './fixtures.js';

export function createFakeTwenty(people: TwentyPerson[] = []): TwentyClient & { phoneCalls: Map<string, unknown>; conversations: unknown[]; failSync: boolean } {
  const phoneCalls = new Map<string, unknown>();
  const conversations: unknown[] = [];
  const t = {
    phoneCalls,
    conversations,
    failSync: false,
    async findPersonByPhone(n: string) {
      return people.find((p) => p.phones.includes(n)) ?? null;
    },
    async getPerson(id: string) {
      return people.find((p) => p.id === id) ?? null;
    },
    async upsertPhoneCall(call: { id: string }, _line: unknown, extras: unknown) {
      if (t.failSync) throw new Error('twenty down');
      phoneCalls.set(call.id, { call, extras });
      return `twenty-${call.id}`;
    },
    async upsertSmsMessage(m: { id: string }) {
      return `twenty-${m.id}`;
    },
    async touchConversation(input: unknown) {
      conversations.push(input);
      return 'conv-1';
    },
  };
  return t as never;
}

export const toE164 = (raw: string | null | undefined): string | null => {
  if (!raw) return null;
  const d = raw.replace(/\D/g, '');
  if (raw.trim().startsWith('+') && d.length >= 8) return `+${d}`;
  if (d.length === 10) return `+1${d}`;
  if (d.length === 11 && d.startsWith('1')) return `+${d}`;
  return null;
};

export interface TestCallDeps extends CallDeps {
  store: MemoryStore;
  provider: FakeProvider;
  twenty: ReturnType<typeof createFakeTwenty>;
  dncDecision: DoNotContactDecision;
  hours: CallingHoursDecision;
}

export function makeCallDeps(overrides: Partial<CallDeps> = {}): TestCallDeps {
  const deps = {
    store: createMemoryStore({ lines: [makeLine()] }),
    provider: createFakeProvider(),
    twenty: createFakeTwenty(),
    dncDecision: { allowed: true } as DoNotContactDecision,
    hours: { allowed: true, timeZone: 'America/New_York', localTime: '10:00' } as CallingHoursDecision,
    toE164,
    recordings: createMemoryRecordingStore(),
    transcriber: null,
    recordingUrl: (id: string) => `https://phone.example.com/api/recordings/${id}?exp=1&sig=x`,
    greetingUrl: async () => null,
    callConfig: { prospectRingSecs: 30, cellRingSecs: 25, browserRingSecs: 15, recordCalls: true, recordingAnnouncement: false },
    log: silentLogger,
    now: () => new Date('2026-03-02T15:00:00.000Z'),
  } as unknown as TestCallDeps;
  const dnc: DoNotContactCheck = { name: 'test', check: async () => deps.dncDecision };
  deps.dnc = dnc;
  deps.callingHours = () => deps.hours;
  return Object.assign(deps, overrides);
}

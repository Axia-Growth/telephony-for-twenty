/**
 * In-memory Store. For tests and local demos only: nothing survives a restart.
 */

import { randomUUID } from 'node:crypto';

import type { Call, OptOut, PhoneLine, SmsMessage, VoicemailGreeting } from '../domain/types.js';
import type { Store } from './types.js';

const nowIso = () => new Date().toISOString();
const clone = <T>(v: T): T => structuredClone(v);

export interface MemoryStore extends Store {
  /** Direct access for tests. */
  readonly data: {
    lines: Map<string, PhoneLine>;
    calls: Map<string, Call>;
    sms: Map<string, SmsMessage>;
    optOuts: Map<string, OptOut>;
    greetings: Map<string, VoicemailGreeting>;
    events: Set<string>;
  };
}

export function createMemoryStore(seed: { lines?: PhoneLine[] } = {}): MemoryStore {
  const data = {
    lines: new Map<string, PhoneLine>(),
    calls: new Map<string, Call>(),
    sms: new Map<string, SmsMessage>(),
    optOuts: new Map<string, OptOut>(),
    greetings: new Map<string, VoicemailGreeting>(),
    events: new Set<string>(),
  };
  for (const line of seed.lines ?? []) data.lines.set(line.id, clone(line));

  const mustGet = <T>(map: Map<string, T>, id: string, what: string): T => {
    const v = map.get(id);
    if (!v) throw new Error(`${what} ${id} not found`);
    return v;
  };

  return {
    data,
    lines: {
      async get(id) {
        const l = data.lines.get(id);
        return l ? clone(l) : null;
      },
      async getByNumber(number) {
        for (const l of data.lines.values()) if (l.number === number) return clone(l);
        return null;
      },
      async getByMember(memberId) {
        for (const l of data.lines.values()) if (l.memberId === memberId && l.status === 'active') return clone(l);
        return null;
      },
      async getByProviderRef(key, value) {
        for (const l of data.lines.values()) if (l.providerRefs[key] === value) return clone(l);
        return null;
      },
      async list() {
        return [...data.lines.values()].map(clone);
      },
      async upsert(line) {
        const existing = line.id
          ? data.lines.get(line.id)
          : [...data.lines.values()].find((l) => l.number === line.number);
        const ts = nowIso();
        const row: PhoneLine = {
          ...line,
          id: existing?.id ?? line.id ?? randomUUID(),
          createdAt: existing?.createdAt ?? ts,
          updatedAt: ts,
        };
        data.lines.set(row.id, clone(row));
        return clone(row);
      },
    },
    calls: {
      async create(call) {
        const ts = nowIso();
        const row: Call = { ...call, id: call.id ?? randomUUID(), createdAt: ts, updatedAt: ts };
        data.calls.set(row.id, clone(row));
        return clone(row);
      },
      async get(id) {
        const c = data.calls.get(id);
        return c ? clone(c) : null;
      },
      async getByLegId(legId) {
        for (const c of data.calls.values()) {
          if (c.repLegId === legId || c.prospectLegId === legId || c.browserLegId === legId) return clone(c);
        }
        return null;
      },
      async update(id, patch) {
        const row = { ...mustGet(data.calls, id, 'call'), ...patch, updatedAt: nowIso() };
        data.calls.set(id, clone(row));
        return clone(row);
      },
      async listUnsynced(limit) {
        return [...data.calls.values()]
          .filter((c) => c.state === 'ended' && !c.twentySyncedAt)
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
          .slice(0, limit)
          .map(clone);
      },
      async listVoicemails(lineIds, { since, limit }) {
        return [...data.calls.values()]
          .filter((c) => c.isVoicemail && lineIds.includes(c.lineId) && c.startedAt >= since)
          .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
          .slice(0, limit)
          .map(clone);
      },
      async listForProspect(prospectNumber, limit) {
        return [...data.calls.values()]
          .filter((c) => c.prospectNumber === prospectNumber)
          .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
          .slice(0, limit)
          .map(clone);
      },
    },
    sms: {
      async insert(message) {
        const ts = nowIso();
        const row: SmsMessage = { ...message, id: message.id ?? randomUUID(), createdAt: ts, updatedAt: ts };
        data.sms.set(row.id, clone(row));
        return clone(row);
      },
      async get(id) {
        const m = data.sms.get(id);
        return m ? clone(m) : null;
      },
      async getByProviderMessageId(pid) {
        for (const m of data.sms.values()) if (m.providerMessageId === pid) return clone(m);
        return null;
      },
      async update(id, patch) {
        const row = { ...mustGet(data.sms, id, 'sms message'), ...patch, updatedAt: nowIso() };
        data.sms.set(id, clone(row));
        return clone(row);
      },
      async listThread(lineNumber, prospectNumber, limit) {
        return [...data.sms.values()]
          .filter((m) => m.repNumber === lineNumber && m.prospectNumber === prospectNumber)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .slice(0, limit)
          .map(clone);
      },
      async listUnsynced(limit) {
        return [...data.sms.values()]
          .filter((m) => !m.twentySyncedAt)
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
          .slice(0, limit)
          .map(clone);
      },
    },
    optOuts: {
      async get(number) {
        const o = data.optOuts.get(number);
        return o ? clone(o) : null;
      },
      async add(optOut) {
        const row: OptOut = { ...optOut, createdAt: data.optOuts.get(optOut.number)?.createdAt ?? nowIso() };
        data.optOuts.set(row.number, clone(row));
        return clone(row);
      },
      async remove(number) {
        data.optOuts.delete(number);
      },
    },
    greetings: {
      async get(memberId) {
        const g = data.greetings.get(memberId);
        return g ? clone(g) : null;
      },
      async put(greeting) {
        data.greetings.set(greeting.memberId, clone(greeting));
        return clone(greeting);
      },
      async remove(memberId) {
        data.greetings.delete(memberId);
      },
    },
    async markEventSeen(eventId) {
      if (data.events.has(eventId)) return false;
      data.events.add(eventId);
      return true;
    },
    async forgetEvent(eventId) {
      data.events.delete(eventId);
    },
    async close() {},
  };
}

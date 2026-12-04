import { afterAll, describe, expect, it } from 'vitest';

import { LEAD_NUMBER, makeLine, newCall, REP_NUMBER } from '../test-support/fixtures.js';
import { createMemoryStore } from './memory.js';
import { createPostgresStore } from './postgres.js';
import type { Store } from './types.js';

/** The same contract runs against every Store implementation. */
function storeContract(name: string, make: () => Promise<Store>) {
  describe(`Store contract: ${name}`, () => {
    let store: Store;
    const fresh = async () => {
      store = await make();
      return store;
    };
    afterAll(async () => store?.close());

    it('upserts and finds lines by id, number, member and provider ref', async () => {
      const s = await fresh();
      const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = makeLine();
      const line = await s.lines.upsert(rest);
      expect((await s.lines.get(line.id))?.number).toBe(REP_NUMBER);
      expect((await s.lines.getByNumber(REP_NUMBER))?.id).toBe(line.id);
      expect((await s.lines.getByMember('member-1'))?.id).toBe(line.id);
      expect((await s.lines.getByProviderRef('sipUsername', 'rep1'))?.id).toBe(line.id);
      const again = await s.lines.upsert({ ...rest, displayName: 'Renamed' });
      expect(again.id).toBe(line.id);
      expect(again.displayName).toBe('Renamed');
      expect(await s.lines.list()).toHaveLength(1);
    });

    it('creates, updates and finds calls by leg id', async () => {
      const s = await fresh();
      const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = makeLine();
      const line = await s.lines.upsert(rest);
      const call = await s.calls.create(newCall({ lineId: line.id }));
      await s.calls.update(call.id, { repLegId: 'leg-r', state: 'rep_answered' });
      const found = await s.calls.getByLegId('leg-r');
      expect(found?.id).toBe(call.id);
      expect(found?.state).toBe('rep_answered');
      expect(await s.calls.listUnsynced(10)).toHaveLength(0);
      await s.calls.update(call.id, { state: 'ended', isVoicemail: true });
      expect(await s.calls.listUnsynced(10)).toHaveLength(1);
      expect(await s.calls.listVoicemails([line.id], { since: '2000-01-01T00:00:00Z', limit: 10 })).toHaveLength(1);
      expect(await s.calls.listForProspect(LEAD_NUMBER, 5)).toHaveLength(1);
    });

    it('stores sms, opt-outs, greetings and dedupes events', async () => {
      const s = await fresh();
      const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = makeLine();
      const line = await s.lines.upsert(rest);
      const msg = await s.sms.insert({
        lineId: line.id,
        provider: 'fake',
        direction: 'outbound',
        prospectNumber: LEAD_NUMBER,
        repNumber: REP_NUMBER,
        body: 'hello',
        status: 'queued',
        providerMessageId: 'pm-1',
        errorCode: null,
        personId: null,
        keyword: null,
        twentyRecordId: null,
        twentySyncedAt: null,
      });
      expect((await s.sms.getByProviderMessageId('pm-1'))?.id).toBe(msg.id);
      await s.sms.update(msg.id, { status: 'delivered' });
      expect((await s.sms.listThread(REP_NUMBER, LEAD_NUMBER, 5))[0].status).toBe('delivered');

      await s.optOuts.add({ number: LEAD_NUMBER, channel: 'sms', source: 'keyword' });
      expect((await s.optOuts.get(LEAD_NUMBER))?.source).toBe('keyword');
      await s.optOuts.remove(LEAD_NUMBER);
      expect(await s.optOuts.get(LEAD_NUMBER)).toBeNull();

      await s.greetings.put({ memberId: 'm', audioKey: 'k', durationSeconds: 3, contentType: 'audio/wav', updatedAt: new Date().toISOString() });
      expect((await s.greetings.get('m'))?.durationSeconds).toBe(3);
      await s.greetings.remove('m');
      expect(await s.greetings.get('m')).toBeNull();

      const id = `evt-${Math.random()}`;
      expect(await s.markEventSeen(id)).toBe(true);
      expect(await s.markEventSeen(id)).toBe(false);
    });
  });
}

storeContract('memory', async () => createMemoryStore());

const pgUrl = process.env.TEST_DATABASE_URL;
if (pgUrl) {
  storeContract('postgres', async () => {
    const { migrate } = await import('./migrate.js');
    await migrate(pgUrl);
    const pg = await import('pg');
    const pool = new pg.default.Pool({ connectionString: pgUrl });
    await pool.query('TRUNCATE calls, sms_messages, opt_outs, voicemail_greetings, webhook_events, phone_lines CASCADE');
    await pool.end();
    return createPostgresStore(pgUrl);
  });
} else {
  describe.skip('Store contract: postgres (set TEST_DATABASE_URL to run)', () => {
    it('skipped', () => {});
  });
}

/**
 * Postgres Store. Schema: packages/companion/migrations/*.sql (run `npm run migrate`).
 *
 * Rows are mapped between snake_case columns and the camelCase domain types
 * generically; the column lists below are the single source of truth.
 */

import { randomUUID } from 'node:crypto';

import pg from 'pg';

import type { Call, OptOut, PhoneLine, SmsMessage, VoicemailGreeting } from '../domain/types.js';
import type { Store } from './types.js';

const snake = (k: string) => k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

const LINE_KEYS = [
  'id', 'memberId', 'memberEmail', 'displayName', 'number', 'cellNumber', 'provider', 'providerRefs', 'status', 'createdAt', 'updatedAt',
] as const;
const CALL_KEYS = [
  'id', 'lineId', 'provider', 'direction', 'channel', 'state', 'outcome', 'prospectNumber', 'repNumber', 'personId',
  'repLegId', 'prospectLegId', 'browserLegId', 'startedAt', 'answeredAt', 'bridgedAt', 'endedAt', 'talkSeconds',
  'endCause', 'recordingKey', 'isVoicemail', 'voicemailHeardAt', 'transcript', 'transcriptStatus', 'twentyRecordId',
  'twentySyncedAt', 'prospectAnsweredAt', 'repMachineDetection', 'prospectMachineDetection', 'voicemailStartedAt',
  'browserEndCause', 'error', 'createdAt', 'updatedAt',
] as const;
const SMS_KEYS = [
  'id', 'lineId', 'provider', 'direction', 'prospectNumber', 'repNumber', 'body', 'status', 'providerMessageId',
  'errorCode', 'personId', 'keyword', 'twentyRecordId', 'twentySyncedAt', 'createdAt', 'updatedAt',
] as const;

/** Convert a pg row to a domain object: snake_case → camelCase, Date → ISO string. */
function fromRow<T>(keys: readonly string[], row: Record<string, unknown>): T {
  const out: Record<string, unknown> = {};
  for (const k of keys) {
    const v = row[snake(k)];
    out[k] = v instanceof Date ? v.toISOString() : v === undefined ? null : v;
  }
  return out as T;
}

function toParams(keys: readonly string[], obj: Record<string, unknown>) {
  const cols: string[] = [];
  const values: unknown[] = [];
  for (const k of keys) {
    if (!(k in obj)) continue;
    cols.push(snake(k));
    const v = obj[k];
    values.push(v !== null && typeof v === 'object' && !(v instanceof Date) ? JSON.stringify(v) : v);
  }
  return { cols, values };
}

export function createPostgresStore(connectionString: string, opts: { pool?: pg.Pool } = {}): Store {
  const pool = opts.pool ?? new pg.Pool({ connectionString, max: 10 });
  const q = async (text: string, values: unknown[] = []) => (await pool.query(text, values)).rows as Record<string, unknown>[];

  const line = (r: Record<string, unknown>) => fromRow<PhoneLine>(LINE_KEYS, r);
  const call = (r: Record<string, unknown>) => {
    const c = fromRow<Call>(CALL_KEYS, r);
    return { ...c, isVoicemail: Boolean(c.isVoicemail) };
  };
  const sms = (r: Record<string, unknown>) => fromRow<SmsMessage>(SMS_KEYS, r);

  async function insert(table: string, keys: readonly string[], obj: Record<string, unknown>) {
    const { cols, values } = toParams(keys, obj);
    const rows = await q(
      `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`,
      values,
    );
    return rows[0];
  }

  async function update(table: string, keys: readonly string[], id: string, patch: Record<string, unknown>) {
    const { cols, values } = toParams(keys.filter((k) => k !== 'id' && k !== 'createdAt' && k !== 'updatedAt'), patch);
    const sets = cols.map((c, i) => `${c} = $${i + 2}`);
    sets.push('updated_at = now()');
    const rows = await q(`UPDATE ${table} SET ${sets.join(', ')} WHERE id = $1 RETURNING *`, [id, ...values]);
    if (!rows[0]) throw new Error(`${table} ${id} not found`);
    return rows[0];
  }

  return {
    lines: {
      async get(id) {
        const [r] = await q('SELECT * FROM phone_lines WHERE id = $1', [id]);
        return r ? line(r) : null;
      },
      async getByNumber(number) {
        const [r] = await q('SELECT * FROM phone_lines WHERE number = $1', [number]);
        return r ? line(r) : null;
      },
      async getByMember(memberId) {
        const [r] = await q(
          "SELECT * FROM phone_lines WHERE member_id = $1 AND status = 'active' ORDER BY created_at LIMIT 1",
          [memberId],
        );
        return r ? line(r) : null;
      },
      async getByProviderRef(key, value) {
        const [r] = await q('SELECT * FROM phone_lines WHERE provider_refs ->> $1 = $2 LIMIT 1', [key, value]);
        return r ? line(r) : null;
      },
      async list() {
        return (await q('SELECT * FROM phone_lines ORDER BY created_at')).map(line);
      },
      async upsert(input) {
        const id = input.id ?? randomUUID();
        const { cols, values } = toParams(LINE_KEYS, { ...input, id });
        const updates = cols.filter((c) => c !== 'id' && c !== 'number').map((c) => `${c} = EXCLUDED.${c}`);
        const [r] = await q(
          `INSERT INTO phone_lines (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')})
           ON CONFLICT (number) DO UPDATE SET ${[...updates, 'updated_at = now()'].join(', ')} RETURNING *`,
          values,
        );
        return line(r);
      },
    },
    calls: {
      async create(input) {
        return call(await insert('calls', CALL_KEYS, { ...input, id: input.id ?? randomUUID() }));
      },
      async get(id) {
        const [r] = await q('SELECT * FROM calls WHERE id = $1', [id]);
        return r ? call(r) : null;
      },
      async getByLegId(legId) {
        const [r] = await q(
          'SELECT * FROM calls WHERE rep_leg_id = $1 OR prospect_leg_id = $1 OR browser_leg_id = $1 ORDER BY created_at DESC LIMIT 1',
          [legId],
        );
        return r ? call(r) : null;
      },
      async update(id, patch) {
        return call(await update('calls', CALL_KEYS, id, patch));
      },
      async listUnsynced(limit) {
        return (
          await q("SELECT * FROM calls WHERE state = 'ended' AND twenty_synced_at IS NULL ORDER BY created_at LIMIT $1", [limit])
        ).map(call);
      },
      async listVoicemails(lineIds, { since, limit }) {
        if (lineIds.length === 0) return [];
        return (
          await q(
            'SELECT * FROM calls WHERE is_voicemail AND line_id = ANY($1::uuid[]) AND started_at >= $2 ORDER BY started_at DESC LIMIT $3',
            [lineIds, since, limit],
          )
        ).map(call);
      },
      async listForProspect(prospectNumber, limit) {
        return (
          await q('SELECT * FROM calls WHERE prospect_number = $1 ORDER BY started_at DESC LIMIT $2', [prospectNumber, limit])
        ).map(call);
      },
    },
    sms: {
      async insert(input) {
        return sms(await insert('sms_messages', SMS_KEYS, { ...input, id: input.id ?? randomUUID() }));
      },
      async get(id) {
        const [r] = await q('SELECT * FROM sms_messages WHERE id = $1', [id]);
        return r ? sms(r) : null;
      },
      async getByProviderMessageId(pid) {
        const [r] = await q('SELECT * FROM sms_messages WHERE provider_message_id = $1', [pid]);
        return r ? sms(r) : null;
      },
      async update(id, patch) {
        return sms(await update('sms_messages', SMS_KEYS, id, patch));
      },
      async listThread(lineNumber, prospectNumber, limit) {
        return (
          await q(
            'SELECT * FROM sms_messages WHERE rep_number = $1 AND prospect_number = $2 ORDER BY created_at DESC LIMIT $3',
            [lineNumber, prospectNumber, limit],
          )
        ).map(sms);
      },
      async listUnsynced(limit) {
        return (await q('SELECT * FROM sms_messages WHERE twenty_synced_at IS NULL ORDER BY created_at LIMIT $1', [limit])).map(
          sms,
        );
      },
    },
    optOuts: {
      async get(number) {
        const [r] = await q('SELECT * FROM opt_outs WHERE number = $1', [number]);
        return r ? fromRow<OptOut>(['number', 'channel', 'source', 'createdAt'], r) : null;
      },
      async add(o) {
        const [r] = await q(
          `INSERT INTO opt_outs (number, channel, source) VALUES ($1, $2, $3)
           ON CONFLICT (number) DO UPDATE SET channel = EXCLUDED.channel, source = EXCLUDED.source RETURNING *`,
          [o.number, o.channel, o.source],
        );
        return fromRow<OptOut>(['number', 'channel', 'source', 'createdAt'], r);
      },
      async remove(number) {
        await q('DELETE FROM opt_outs WHERE number = $1', [number]);
      },
    },
    greetings: {
      async get(memberId) {
        const [r] = await q('SELECT * FROM voicemail_greetings WHERE member_id = $1', [memberId]);
        if (!r) return null;
        const g = fromRow<VoicemailGreeting>(['memberId', 'audioKey', 'durationSeconds', 'contentType', 'updatedAt'], r);
        return { ...g, durationSeconds: Number(g.durationSeconds) };
      },
      async put(g) {
        await q(
          `INSERT INTO voicemail_greetings (member_id, audio_key, duration_seconds, content_type, updated_at)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (member_id) DO UPDATE SET audio_key = EXCLUDED.audio_key, duration_seconds = EXCLUDED.duration_seconds,
             content_type = EXCLUDED.content_type, updated_at = EXCLUDED.updated_at`,
          [g.memberId, g.audioKey, g.durationSeconds, g.contentType, g.updatedAt],
        );
        return g;
      },
      async remove(memberId) {
        await q('DELETE FROM voicemail_greetings WHERE member_id = $1', [memberId]);
      },
    },
    async markEventSeen(eventId) {
      const rows = await q('INSERT INTO webhook_events (event_id) VALUES ($1) ON CONFLICT DO NOTHING RETURNING event_id', [eventId]);
      return rows.length === 1;
    },
    async forgetEvent(eventId) {
      await q('DELETE FROM webhook_events WHERE event_id = $1', [eventId]);
    },
    async close() {
      if (!opts.pool) await pool.end();
    },
  };
}

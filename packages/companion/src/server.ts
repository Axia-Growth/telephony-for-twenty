/**
 * Companion entrypoint: `npm start` (after `npm run build`).
 * Reads configuration from the environment (see .env.example), picks the
 * store (Postgres when DATABASE_URL is set, else in-memory for demos), wires
 * the provider adapter and starts the HTTP server plus a periodic sweep that
 * retries Twenty syncs.
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { serve } from '@hono/node-server';

import { sweepUnsyncedCalls, type CallDeps } from './calls/service.js';
import { checkCallingHours } from './compliance/calling-hours.js';
import { createDoNotContact } from './compliance/do-not-contact.js';
import { loadConfig, type CompanionConfig } from './config.js';
import { toE164 } from './domain/phone.js';
import { createApp, makeGreetingUrl, makeRecordingUrl, type AppDeps } from './http/app.js';
import { consoleLogger, type Logger } from './log.js';
import { createProvider } from './providers/registry.js';
import { createFsRecordingStore } from './recordings/fs-store.js';
import { handleSmsEvent, sendSms, syncSmsMessage, type SmsDeps } from './sms/service.js';
import { createMemoryStore } from './store/memory.js';
import { createPostgresStore } from './store/postgres.js';
import type { Store } from './store/types.js';
import { createDeepgramTranscriber } from './transcription/deepgram.js';
import { createTwentyAuth } from './twenty/auth.js';
import { createTwentyClient } from './twenty/client.js';

export const SWEEP_INTERVAL_MS = 60_000;

/** Build every dependency from configuration. Exported for tests and custom hosts. */
export function buildDeps(config: CompanionConfig, opts: { store?: Store; log?: Logger; fetchImpl?: typeof fetch } = {}): AppDeps & { smsDeps: SmsDeps } {
  const log = opts.log ?? consoleLogger;
  const store = opts.store ?? (config.database.url ? createPostgresStore(config.database.url) : createMemoryStore());
  const provider = createProvider(config, { fetchImpl: opts.fetchImpl });
  const twenty = createTwentyClient({ apiUrl: config.twenty.apiUrl, apiKey: config.twenty.apiKey, fetchImpl: opts.fetchImpl });
  const dnc = createDoNotContact(config, store, { fetchImpl: opts.fetchImpl });
  const smsDeps: SmsDeps = { store, provider, twenty, dnc, config, log };
  const callDeps: CallDeps = {
    store,
    provider,
    twenty,
    dnc,
    callingHours: (input) => checkCallingHours(input, config.compliance.callingHours),
    toE164: (raw) => toE164(raw),
    recordings: createFsRecordingStore(config.recordings.dir),
    transcriber: config.transcription.deepgramApiKey
      ? createDeepgramTranscriber({ apiKey: config.transcription.deepgramApiKey, model: config.transcription.deepgramModel, fetchImpl: opts.fetchImpl })
      : null,
    recordingUrl: makeRecordingUrl(config),
    greetingUrl: makeGreetingUrl(config, store),
    callConfig: {
      prospectRingSecs: config.calls.prospectRingSecs,
      cellRingSecs: config.calls.cellRingSecs,
      browserRingSecs: config.calls.browserRingSecs,
      recordCalls: config.recordings.enabled,
      recordingAnnouncement: config.recordings.announce,
    },
    log,
  };
  return {
    ...callDeps,
    config,
    smsDeps,
    twentyAuth: createTwentyAuth({
      apiUrl: config.twenty.apiUrl,
      expectedWorkspaceId: config.twenty.expectedWorkspaceId,
      expectedApplicationId: config.twenty.expectedApplicationId,
      fetchImpl: opts.fetchImpl,
    }),
    sms: {
      send: (member, input) => sendSms(member, input, smsDeps),
      handleEvent: (event) => handleSmsEvent(event, smsDeps),
    },
    assetsDir: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public/build'),
  };
}

/** Retry Twenty syncs for calls and texts that failed to write. */
export async function sweep(deps: AppDeps & { smsDeps: SmsDeps }): Promise<void> {
  await sweepUnsyncedCalls(deps);
  for (const message of await deps.store.sms.listUnsynced(50)) await syncSmsMessage(message, deps.smsDeps);
}

export function main(): void {
  const config = loadConfig(process.env);
  const deps = buildDeps(config);
  const app = createApp(deps);
  const server = serve({ fetch: app.fetch, port: config.port });
  deps.log.info('companion listening', {
    port: config.port,
    provider: deps.provider.id,
    store: config.database.url ? 'postgres' : 'memory',
    transcription: deps.transcriber ? deps.transcriber.name : 'off',
  });
  if (!config.database.url) deps.log.warn('DATABASE_URL is not set: using the in-memory store, nothing survives a restart');

  let sweeping = false;
  const timer = setInterval(() => {
    if (sweeping) return;
    sweeping = true;
    sweep(deps)
      .catch((err: unknown) => deps.log.error('sweep failed', { error: err instanceof Error ? err.message.slice(0, 200) : 'unknown' }))
      .finally(() => (sweeping = false));
  }, SWEEP_INTERVAL_MS);

  const shutdown = () => {
    clearInterval(timer);
    server.close();
    void deps.store.close().finally(() => process.exit(0));
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    main();
  } catch (err) {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  }
}

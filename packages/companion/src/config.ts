/**
 * Companion configuration, read once from the environment.
 * Every variable is documented in packages/companion/.env.example.
 * Secrets are read here and passed down explicitly; never log a value.
 */

import type { CallingHoursConfig } from './compliance/types.js';

export interface CompanionConfig {
  port: number;
  /** Public https origin of this companion, e.g. https://phone.example.com (used in webhook + signed URLs). */
  publicBaseUrl: string;
  /** Twenty origin(s) allowed to frame /dialer and call the API (CORS + frame-ancestors). */
  twentyOrigins: string[];

  twenty: {
    /** Twenty server base URL, e.g. https://crm.example.com */
    apiUrl: string;
    /** API key used by the companion to write records. Secret. */
    apiKey: string;
    /** If set, app tokens must belong to this workspace. */
    expectedWorkspaceId: string | null;
    /** If set, app tokens must be issued for this application id. */
    expectedApplicationId: string | null;
  };

  /** HMAC secret for dialer sessions and signed audio URLs. Secret, >= 32 chars. */
  sessionSecret: string;

  provider: {
    id: string;
    telnyx: {
      apiKey: string;
      /** Base64 Ed25519 public key from the Telnyx portal, for webhook verification. */
      webhookPublicKey: string;
      callControlAppId: string;
      messagingProfileId: string;
      /** Credential connection used for browser calling (WebRTC). */
      credentialConnectionId: string;
      apiBaseUrl: string;
    };
  };

  database: {
    /** postgres://... ; when empty the in-memory store is used (dev only). */
    url: string | null;
  };

  recordings: {
    /** Directory for the filesystem recording store. */
    dir: string;
    /** Lifetime of signed audio URLs, seconds. */
    signedUrlTtlSecs: number;
    /** Record calls (dual channel). */
    enabled: boolean;
    /** Speak a recording notice to the lead before bridging. */
    announce: boolean;
  };

  transcription: {
    deepgramApiKey: string | null;
    deepgramModel: string;
  };

  compliance: {
    callingHours: CallingHoursConfig;
    /** Optional HTTP do-not-contact endpoint (see docs/compliance.md). */
    dncUrl: string | null;
    dncToken: string | null;
    dncTimeoutMs: number;
    /** Organization name used in HELP / STOP auto-replies. */
    smsBrandName: string;
    /** Support contact used in the HELP auto-reply. */
    smsHelpContact: string;
  };

  calls: {
    /** Seconds to ring the rep's browser before falling back to cell / voicemail. */
    browserRingSecs: number;
    /** Seconds to ring the rep's cell (cell-bridge mode and fallback). */
    cellRingSecs: number;
    /** Seconds to ring the lead. */
    prospectRingSecs: number;
  };
}

type Env = Record<string, string | undefined>;

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

const str = (env: Env, key: string, fallback = ''): string => (env[key] ?? fallback).trim();
const int = (env: Env, key: string, fallback: number): number => {
  const raw = env[key];
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new ConfigError(`${key} must be a number`);
  return n;
};
const bool = (env: Env, key: string, fallback: boolean): boolean => {
  const raw = env[key]?.trim().toLowerCase();
  if (!raw) return fallback;
  return ['1', 'true', 'yes', 'on'].includes(raw);
};

/** Parse "HH:MM" (24h) into minutes after midnight. */
export function parseClock(value: string, key: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!m) throw new ConfigError(`${key} must look like HH:MM (24-hour), got "${value}"`);
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 24 || min > 59 || (h === 24 && min !== 0)) throw new ConfigError(`${key} is not a valid time`);
  return h * 60 + min;
}

export function parseDays(value: string): number[] {
  const days = value
    .split(',')
    .map((d) => Number(d.trim()))
    .filter((d) => Number.isInteger(d) && d >= 1 && d <= 7);
  if (days.length === 0) throw new ConfigError('CALLING_DAYS must list ISO weekdays 1-7, e.g. "1,2,3,4,5"');
  return [...new Set(days)].sort();
}

/** Defaults: 9:00 AM to 8:00 PM in the lead's local time, every day, unknown zone blocked. */
export const DEFAULT_CALLING_HOURS: CallingHoursConfig = {
  startMinute: 9 * 60,
  endMinute: 20 * 60,
  days: [1, 2, 3, 4, 5, 6, 7],
  unknownTimeZone: 'block',
};

export function loadCallingHours(env: Env): CallingHoursConfig {
  const startMinute = parseClock(str(env, 'CALLING_HOURS_START', '09:00'), 'CALLING_HOURS_START');
  const endMinute = parseClock(str(env, 'CALLING_HOURS_END', '20:00'), 'CALLING_HOURS_END');
  if (endMinute <= startMinute) throw new ConfigError('CALLING_HOURS_END must be later than CALLING_HOURS_START');
  const unknown = str(env, 'CALLING_HOURS_UNKNOWN_TIME_ZONE', 'block');
  if (unknown !== 'block' && unknown !== 'allow') {
    throw new ConfigError('CALLING_HOURS_UNKNOWN_TIME_ZONE must be "block" or "allow"');
  }
  return {
    startMinute,
    endMinute,
    days: parseDays(str(env, 'CALLING_DAYS', '1,2,3,4,5,6,7')),
    unknownTimeZone: unknown,
  };
}

/**
 * Load and validate configuration. `strict` (the default for `npm start`)
 * requires every production secret; tests pass `strict: false`.
 */
export function loadConfig(env: Env = process.env, opts: { strict?: boolean } = {}): CompanionConfig {
  const strict = opts.strict ?? true;
  const config: CompanionConfig = {
    port: int(env, 'PORT', 8787),
    publicBaseUrl: str(env, 'PUBLIC_BASE_URL', 'http://localhost:8787').replace(/\/+$/, ''),
    twentyOrigins: str(env, 'TWENTY_ORIGINS')
      .split(',')
      .map((o) => o.trim().replace(/\/+$/, ''))
      .filter(Boolean),
    twenty: {
      apiUrl: str(env, 'TWENTY_API_URL').replace(/\/+$/, ''),
      apiKey: str(env, 'TWENTY_API_KEY'),
      expectedWorkspaceId: str(env, 'TWENTY_WORKSPACE_ID') || null,
      expectedApplicationId: str(env, 'TWENTY_APPLICATION_ID') || null,
    },
    sessionSecret: str(env, 'SESSION_SECRET'),
    provider: {
      id: str(env, 'TELEPHONY_PROVIDER', 'telnyx'),
      telnyx: {
        apiKey: str(env, 'TELNYX_API_KEY'),
        webhookPublicKey: str(env, 'TELNYX_WEBHOOK_PUBLIC_KEY'),
        callControlAppId: str(env, 'TELNYX_CALL_CONTROL_APP_ID'),
        messagingProfileId: str(env, 'TELNYX_MESSAGING_PROFILE_ID'),
        credentialConnectionId: str(env, 'TELNYX_CREDENTIAL_CONNECTION_ID'),
        apiBaseUrl: str(env, 'TELNYX_API_BASE_URL', 'https://api.telnyx.com/v2').replace(/\/+$/, ''),
      },
    },
    database: { url: str(env, 'DATABASE_URL') || null },
    recordings: {
      dir: str(env, 'RECORDINGS_DIR', './data/recordings'),
      signedUrlTtlSecs: int(env, 'SIGNED_URL_TTL_SECONDS', 3600),
      enabled: bool(env, 'RECORD_CALLS', true),
      announce: bool(env, 'RECORDING_ANNOUNCEMENT', true),
    },
    transcription: {
      deepgramApiKey: str(env, 'DEEPGRAM_API_KEY') || null,
      deepgramModel: str(env, 'DEEPGRAM_MODEL', 'nova-3'),
    },
    compliance: {
      callingHours: loadCallingHours(env),
      dncUrl: str(env, 'DNC_CHECK_URL') || null,
      dncToken: str(env, 'DNC_CHECK_TOKEN') || null,
      dncTimeoutMs: int(env, 'DNC_CHECK_TIMEOUT_MS', 3000),
      smsBrandName: str(env, 'SMS_BRAND_NAME', 'Our team'),
      smsHelpContact: str(env, 'SMS_HELP_CONTACT', ''),
    },
    calls: {
      browserRingSecs: int(env, 'BROWSER_RING_SECONDS', 15),
      cellRingSecs: int(env, 'CELL_RING_SECONDS', 25),
      prospectRingSecs: int(env, 'PROSPECT_RING_SECONDS', 30),
    },
  };

  if (strict) {
    const missing: string[] = [];
    if (!config.twenty.apiUrl) missing.push('TWENTY_API_URL');
    if (!config.twenty.apiKey) missing.push('TWENTY_API_KEY');
    if (config.sessionSecret.length < 32) missing.push('SESSION_SECRET (>= 32 characters)');
    if (config.twentyOrigins.length === 0) missing.push('TWENTY_ORIGINS');
    if (config.provider.id === 'telnyx') {
      if (!config.provider.telnyx.apiKey) missing.push('TELNYX_API_KEY');
      if (!config.provider.telnyx.webhookPublicKey) missing.push('TELNYX_WEBHOOK_PUBLIC_KEY');
      if (!config.provider.telnyx.callControlAppId) missing.push('TELNYX_CALL_CONTROL_APP_ID');
    }
    if (missing.length) throw new ConfigError(`Missing required configuration: ${missing.join(', ')}`);
  }
  return config;
}

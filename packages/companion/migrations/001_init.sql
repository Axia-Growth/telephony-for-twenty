-- Telephony for Twenty companion: initial schema.
-- Applied by `npm run migrate` (src/store/migrate.ts). Idempotent.

CREATE TABLE IF NOT EXISTS phone_lines (
  id              uuid PRIMARY KEY,
  member_id       text NOT NULL,
  member_email    text,
  display_name    text,
  number          text NOT NULL UNIQUE,
  cell_number     text,
  provider        text NOT NULL,
  provider_refs   jsonb NOT NULL DEFAULT '{}'::jsonb,
  status          text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS phone_lines_member_idx ON phone_lines (member_id);

CREATE TABLE IF NOT EXISTS calls (
  id                          uuid PRIMARY KEY,
  line_id                     uuid NOT NULL REFERENCES phone_lines (id),
  provider                    text NOT NULL,
  direction                   text NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  channel                     text NOT NULL CHECK (channel IN ('browser', 'cell_bridge')),
  state                       text NOT NULL,
  outcome                     text,
  prospect_number             text NOT NULL,
  rep_number                  text NOT NULL,
  person_id                   text,
  rep_leg_id                  text,
  prospect_leg_id             text,
  browser_leg_id              text,
  started_at                  timestamptz NOT NULL,
  answered_at                 timestamptz,
  bridged_at                  timestamptz,
  ended_at                    timestamptz,
  talk_seconds                integer,
  end_cause                   text,
  recording_key               text,
  is_voicemail                boolean NOT NULL DEFAULT false,
  voicemail_heard_at          timestamptz,
  transcript                  text,
  transcript_status           text NOT NULL DEFAULT 'none',
  twenty_record_id            text,
  twenty_synced_at            timestamptz,
  prospect_answered_at        timestamptz,
  rep_machine_detection       text,
  prospect_machine_detection  text,
  voicemail_started_at        timestamptz,
  browser_end_cause           text,
  error                       text,
  created_at                  timestamptz NOT NULL DEFAULT now(),
  updated_at                  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS calls_rep_leg_idx ON calls (rep_leg_id);
CREATE INDEX IF NOT EXISTS calls_prospect_leg_idx ON calls (prospect_leg_id);
CREATE INDEX IF NOT EXISTS calls_browser_leg_idx ON calls (browser_leg_id);
CREATE INDEX IF NOT EXISTS calls_unsynced_idx ON calls (created_at) WHERE state = 'ended' AND twenty_synced_at IS NULL;
CREATE INDEX IF NOT EXISTS calls_voicemail_idx ON calls (line_id, started_at DESC) WHERE is_voicemail;
CREATE INDEX IF NOT EXISTS calls_prospect_idx ON calls (prospect_number, started_at DESC);

CREATE TABLE IF NOT EXISTS sms_messages (
  id                    uuid PRIMARY KEY,
  line_id               uuid NOT NULL REFERENCES phone_lines (id),
  provider              text NOT NULL,
  direction             text NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  prospect_number       text NOT NULL,
  rep_number            text NOT NULL,
  body                  text NOT NULL,
  status                text NOT NULL,
  provider_message_id   text UNIQUE,
  error_code            text,
  person_id             text,
  keyword               text CHECK (keyword IN ('STOP', 'HELP', 'START')),
  twenty_record_id      text,
  twenty_synced_at      timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sms_thread_idx ON sms_messages (rep_number, prospect_number, created_at DESC);
CREATE INDEX IF NOT EXISTS sms_unsynced_idx ON sms_messages (created_at) WHERE twenty_synced_at IS NULL;

CREATE TABLE IF NOT EXISTS opt_outs (
  number      text PRIMARY KEY,
  channel     text NOT NULL CHECK (channel IN ('sms', 'all')),
  source      text NOT NULL CHECK (source IN ('keyword', 'manual', 'import')),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS voicemail_greetings (
  member_id         text PRIMARY KEY,
  audio_key         text NOT NULL,
  duration_seconds  numeric NOT NULL,
  content_type      text NOT NULL,
  updated_at        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS webhook_events (
  event_id    text PRIMARY KEY,
  received_at timestamptz NOT NULL DEFAULT now()
);

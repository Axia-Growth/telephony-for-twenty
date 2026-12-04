# Telephony for Twenty: companion service

The companion is the self-hosted half of Telephony for Twenty. The Twenty app
(`packages/twenty-app`) adds the Call and Text buttons, the Phone tab and the
Inbox to Twenty; this service does everything that needs a server:

- **Browser dialer** (`/dialer`), embedded in Twenty's Call panel as an iframe
  (Twenty front components cannot run WebRTC themselves).
- **Standby page** (`/standby`) that keeps a rep's browser line registered for
  inbound calls, lists voicemails and records the rep's voicemail greeting.
- **Cell-bridge calling**: ring the rep's mobile first, then dial the lead from
  the rep's line once a human answered.
- **Inbound routing**: ring the browser → fall back to the rep's cell →
  voicemail (the rep's recorded greeting, or a spoken default).
- **Recordings** and **voicemails** stored on disk, served only through
  short-lived signed links; optional **Deepgram transcripts**.
- **SMS** send and receive, with STOP / HELP / START handling.
- **Compliance gates** on every outbound call and text: a pluggable
  do-not-contact check that fails closed, and calling hours in the lead's local
  time (default 9:00 AM to 8:00 PM, configurable).
- Writes `phoneCall`, `smsMessage` and `conversation` records to Twenty.

All telephony goes through one **provider adapter** (`src/providers/`). v0.1
ships Telnyx; see the repository README for the roadmap.

## Run it

```bash
# from the repository root
npm ci
npm run build --workspace packages/companion
cp packages/companion/.env.example packages/companion/.env   # then fill it in
cd packages/companion
set -a && . ./.env && set +a
npm run migrate        # needs DATABASE_URL
npm start
```

Or with Docker (companion + Postgres):

```bash
cd packages/companion
cp .env.example .env   # fill it in
docker compose up -d --build
docker compose run --rm companion node dist/store/migrate.js
```

Put the companion behind HTTPS. Then:

1. Point your provider's voice and messaging webhooks at
   `https://<your companion>/webhooks/<provider>` (e.g. `/webhooks/telnyx`).
2. Set the Twenty app's `COMPANION_BASE_URL` application variable to
   `https://<your companion>`.
3. Give each rep a line (dry run first; `--apply` buys a number):

   ```bash
   npm run provision -- --member <workspaceMemberId> --email rep@example.com \
     --name "Rep Name" --area-code 555 --cell +15555550101
   npm run provision -- --member <workspaceMemberId> --area-code 555 --apply
   ```

Every environment variable is documented in [`.env.example`](./.env.example).

## Layout

| Path | What |
|---|---|
| `src/server.ts` | Entrypoint: config, store, provider, HTTP server, sync sweep |
| `src/http/app.ts` | All routes (see `docs/companion-api.md`) |
| `src/calls/` | Pure call state machine + call service (compliance gates, recordings, Twenty sync) |
| `src/sms/` | SMS send / inbound / keyword handling |
| `src/compliance/` | Do-not-contact (fail closed) and calling hours |
| `src/providers/` | Provider adapter interface, registry, Telnyx adapter |
| `src/voicemail/` | Greetings and voicemail inbox |
| `src/recordings/`, `src/transcription/` | Recording storage, signed URLs, Deepgram |
| `src/twenty/` | Twenty app-token verification and REST client |
| `src/store/` | Store interface, Postgres + in-memory implementations |
| `src/pages/`, `src/browser/` | Dialer/standby HTML and their browser bundles |
| `src/cli/provision.ts` | Line provisioning CLI |
| `migrations/` | Postgres schema |

## Develop

```bash
npm test            # vitest
npm run typecheck   # server + browser code
TEST_DATABASE_URL=postgres://... npm test   # also runs the Postgres store contract
```

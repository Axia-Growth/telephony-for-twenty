# Telephony for Twenty

Open-source calling and texting for [Twenty](https://twenty.com) CRM.

Call and text leads from Person records. Calls and texts land on a Phone tab
and in an Inbox. Voicemail, recordings and transcripts are included. It runs
on your own infrastructure with a telephony provider you choose. Telnyx is the
first supported provider; Twilio and Vonage are on the roadmap.

> **Independent project.** Telephony for Twenty is a community project. It is
> not made, endorsed or supported by Twenty. "Twenty" is used only to describe
> what this software works with; no Twenty logo or branding is used.

## What's in the box

| Package | What it is |
|---|---|
| [`packages/twenty-app`](packages/twenty-app) | The Twenty app: `phoneCall`, `smsMessage` and `conversation` objects, **Call** and **Text** buttons on Person records, a **Phone** tab (texts and calls in one thread), **Inbox** views and navigation. No logic functions, no secrets. |
| [`packages/companion`](packages/companion) | The self-hosted companion service: browser dialer and standby pages (WebRTC), cell-bridge click-to-call, inbound ringing with cell and voicemail fallback, voicemail greetings and inbox, recording storage, Deepgram transcripts, SMS with STOP / HELP / START handling, do-not-contact checks that fail closed, and calling hours (default **9 AM–8 PM in the lead's local time**). |

Why two pieces: Twenty front components run in a sandboxed Web Worker with no
WebRTC, and a marketplace app should not hold provider credentials. The
companion does the telephony; the app embeds it. See
[docs/architecture.md](docs/architecture.md).

## Compatibility

| | Supported |
|---|---|
| Twenty app SDK | `twenty-sdk` **2.43.0 and newer** (CI builds against 2.43.0 and the latest release) |
| In-panel browser calling | Needs a Twenty server that honors `requestedIframeMediaPermissions` (twenty-sdk 2.56+). On older servers the Call panel shows an **Open dialer in a new tab** link instead. |
| Twenty CLI | The commands below use the CLI bundled with `twenty-sdk` 2.43. Newer SDKs ship the CLI as the standalone `twenty` package (Node 24.5+): use `twenty auth login` and `twenty app install` instead (it expects a `yarn.lock` in the app folder; run `yarn install` there first). CI builds both ways. |
| Logic functions | Not used. The app installs with `LOGIC_FUNCTION_TYPE` disabled. |
| Node.js | 22 or newer (companion and build tooling) |
| Database | PostgreSQL 14+ for the companion (in-memory store for local trials only) |
| Providers | Telnyx (0.1.0) |

## Setup

You need: a Twenty workspace you administer, a host for the companion with a
public HTTPS URL (e.g. `https://phone.example.com`), PostgreSQL, and a Telnyx
account.

### 1. Telnyx (first provider)

In the Telnyx portal:

1. Create an **API key** → `TELNYX_API_KEY`.
2. Copy the account's **webhook public key** (Ed25519) → `TELNYX_WEBHOOK_PUBLIC_KEY`.
3. Create a **Call Control application** with webhook URL
   `https://phone.example.com/webhooks/telnyx` → `TELNYX_CALL_CONTROL_APP_ID`.
4. Create a **messaging profile** with the same webhook URL →
   `TELNYX_MESSAGING_PROFILE_ID` (US texting also needs an approved 10DLC
   campaign).
5. Create a **credential connection** for browser calling, also pointing its
   webhooks at the same URL → `TELNYX_CREDENTIAL_CONNECTION_ID`.

### 2. Companion

```bash
git clone https://github.com/Axia-Growth/telephony-for-twenty.git
cd telephony-for-twenty/packages/companion
cp .env.example .env                                   # fill in every value; see comments in the file
docker compose up -d --build                           # companion + postgres
docker compose run --rm companion node dist/store/migrate.js
```

Put the companion behind HTTPS (a reverse proxy) before pointing Twenty and
your provider's webhooks at it.

Or without Docker: `npm ci && npm run build -w @telephony-for-twenty/companion`,
then `npm run migrate` and `npm start` inside `packages/companion`.

Key settings (all documented in [`.env.example`](packages/companion/.env.example)):

| Variable | Purpose |
|---|---|
| `PUBLIC_BASE_URL` | The companion's public HTTPS origin |
| `TWENTY_API_URL`, `TWENTY_API_KEY` | Your Twenty server and an API key the companion uses to write call / text records |
| `TWENTY_ORIGINS` | Twenty origin(s) allowed to embed the dialer and call the API |
| `SESSION_SECRET` | 32+ random characters for dialer sessions and signed audio URLs |
| `TELEPHONY_PROVIDER` | `telnyx` |
| `CALLING_HOURS_START` / `CALLING_HOURS_END` | Lead-local calling window, default `09:00` / `20:00` |
| `DNC_CHECK_URL` | Optional external do-not-contact endpoint (fail closed) |
| `DEEPGRAM_API_KEY` | Optional, enables transcripts |

Give each rep a line (dry run by default; `--apply` buys or attaches the number
and creates the browser credential):

```bash
npm run provision -- --member <workspaceMemberId> --email rep@example.com \
  --name "Rep Name" --area-code 555 [--cell +15555550101] [--apply]
# or attach a number the provider account already owns:
npm run provision -- --member <workspaceMemberId> --number +15555550100 --attach [--apply]
```

Buying a number costs money on your provider account.

### 3. Twenty app

```bash
cd packages/twenty-app
npx twenty remote:add                       # point the CLI at your Twenty server
COMPANION_ORIGIN=https://phone.example.com npx twenty app:install
```

Then, in Twenty, set the app's **`COMPANION_BASE_URL`** variable to
`https://phone.example.com` (Settings → Apps → Telephony for Twenty). It is
the only setting and it is not secret. `COMPANION_ORIGIN` at build time is the
origin the app asks Twenty to grant microphone access to inside the Call panel.

Once the app is published to npm / the Twenty marketplace you will be able to
install it from there and only set `COMPANION_BASE_URL`.

## Compliance

Do-not-contact and calling-hours checks run before every outbound call and
text and **fail closed**. Calling hours default to 9:00 AM–8:00 PM in the
lead's local time and are configurable. STOP / HELP / START are handled
automatically. Details and configuration:
[docs/compliance.md](docs/compliance.md). This is not legal advice.

## Documentation

- [Architecture](docs/architecture.md)
- [Data model](docs/data-model.md)
- [Companion HTTP API](docs/companion-api.md)
- [Provider adapters](docs/providers.md)
- [Compliance controls](docs/compliance.md)
- [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Changelog](CHANGELOG.md)

## Roadmap

- **Twilio adapter** (Programmable Voice, Voice JS SDK, Messaging)
- **Vonage adapter** (Voice API, Client SDK, Messages API)
- S3-compatible recording storage
- Publish the Twenty app to npm and list it on the Twenty marketplace
- Per-workspace calling-hours overrides and holiday calendars
- MMS

## Trademarks

Twenty is a trademark of its respective owner. Telnyx, Twilio, Vonage and
Deepgram are trademarks of their respective owners. They are named only to
describe compatibility. This project uses its own name and logo.

## License

[MIT](LICENSE)

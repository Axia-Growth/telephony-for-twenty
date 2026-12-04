# v0.1 build record

What was delivered in the first version, how it was verified, and what is
still stubbed. Companion to [UNDO.md](UNDO.md) and [CHANGELOG.md](CHANGELOG.md).

## Delivered

| Area | Where |
|---|---|
| MIT license, semver 0.1.0 | `LICENSE`, `package.json` files |
| Twenty app (objects, Call / Text buttons, Phone tab, Inbox views + nav, read-only role, marketplace metadata, original logo, fresh identifiers, no logic functions, no secrets, one non-secret `COMPANION_BASE_URL` variable, `requestedIframeMediaPermissions` for the companion origin) | `packages/twenty-app` |
| Provider adapter interface (calls, WebRTC token, SMS, recordings, webhooks + signature verification, number provisioning) and a reusable contract test suite | `packages/companion/src/providers/types.ts`, `contract.ts` |
| Telnyx adapter (Call Control, WebRTC tokens, messaging, Ed25519 webhook verification, numbers); every Telnyx HTTP call lives in this folder | `packages/companion/src/providers/telnyx` |
| Companion: browser dialer + standby pages, cell-bridge click-to-call, inbound ring → cell → voicemail, voicemail greetings + inbox, recording store + signed URLs, Deepgram transcripts, Twenty writer | `packages/companion/src` |
| SMS with STOP / HELP / START | `packages/companion/src/sms` |
| Do-not-contact check, pluggable, fails closed | `packages/companion/src/compliance/do-not-contact.ts` |
| Calling hours, default 9:00 AM–8:00 PM lead-local, configurable | `packages/companion/src/compliance/calling-hours.ts`, `src/config.ts` |
| Postgres store + migrations, in-memory store | `packages/companion/src/store`, `migrations/` |
| CI (scrub check, companion on Node 22/24 with Postgres, app on twenty-sdk 2.43.0 and latest, Docker build) | `.github/workflows/ci.yml` |
| npm publish workflow with provenance (configured, never run, no `NPM_TOKEN`) | `.github/workflows/publish-twenty-app.yml` |
| Issue templates (bug, feature, provider adapter), PR template | `.github/` |
| Docs | `README.md`, `docs/*.md`, `CONTRIBUTING.md`, `SECURITY.md` |

## Verification (local, before opening the PR)

| Check | Result |
|---|---|
| `npm ci` | 210 packages, clean |
| `npm run typecheck` | 0 errors (companion server + browser code, Twenty app on twenty-sdk 2.43.0) |
| `npm test` (companion, vitest) | 16 files, 220 passed, 1 skipped (Postgres contract: runs in CI with `TEST_DATABASE_URL`) |
| Postgres store contract against PGlite (Postgres compiled to WASM), in-process | 3 / 3 passed, migration applies |
| `npm test` (Twenty app, node --test) | 16 passed, 0 failed |
| `npm run build` | companion `tsc` + browser bundles (`dialer.js`, `standby.js`); Twenty app `twenty dev:build` → `Build succeeded`, manifest includes `requestedIframeMediaPermissions` |
| `node scripts/scrub-check.mjs` | clean |
| Companion smoke run with placeholder env | `/healthz` 200, `/dialer` without session 401, unsigned webhook 401 |

## CI on the pull request

All six jobs green on commit `612fe3a`: scrub check; companion on Node 22 and
24 (typecheck, tests including the Postgres store contract against a real
Postgres 16 service, build); companion Docker image; Twenty app on
twenty-sdk 2.43.0 (bundled CLI); Twenty app on the latest twenty-sdk with the
standalone `twenty` CLI (Node 24, standalone yarn project).

## Still stubbed or out of scope in 0.1.0

- Recording storage is filesystem only; an S3-compatible store is roadmap.
- The normalized call event has no speak / playback status, so a voicemail
  greeting that fails to play does not yet fall back to the spoken default.
- No mark-read / mark-unread action in the Inbox yet (the app role is
  read-only and the companion has no endpoint for it).
- The microphone-permission origin is fixed when the app is built
  (`COMPANION_ORIGIN`); the "open dialer in a new tab" link always works.
- Number purchase: if the provider's number order is still pending, re-run the
  provision CLI with `--attach`.
- Not exercised against a live provider account or a live Twenty server in
  this PR; all provider and Twenty traffic is covered by fake-fetch tests.
- Twilio and Vonage adapters: roadmap.
- Not published to npm; not listed on the Twenty marketplace.

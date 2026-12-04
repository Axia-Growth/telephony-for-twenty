# Architecture

```
┌──────────────────────── Twenty (your server) ────────────────────────┐
│  Telephony for Twenty app (packages/twenty-app)                       │
│   • objects: phoneCall, smsMessage, conversation (read-only role)     │
│   • Call / Text buttons on Person, Phone tab, Inbox views + nav       │
│   • front components run in a sandboxed Web Worker: no WebRTC         │
│        │ Bearer <Twenty app token>          │ <iframe allow=microphone>│
└────────┼────────────────────────────────────┼────────────────────────┘
         ▼                                    ▼
┌──────────────────── Companion (packages/companion, self-hosted) ─────┐
│  HTTP API (Hono)            /dialer and /standby pages (WebRTC)       │
│  ├─ Twenty token verification (asks YOUR Twenty server who it is)     │
│  ├─ compliance: do-not-contact (fail closed) + calling hours          │
│  ├─ calls: state machine (browser, cell bridge, inbound, voicemail)   │
│  ├─ sms: send, inbound, STOP / HELP / START                           │
│  ├─ voicemail greetings + inbox, recordings store, transcription      │
│  ├─ Twenty writer (REST + API key): phoneCall / smsMessage / convo    │
│  └─ ProviderAdapter ──► Telnyx adapter (Twilio, Vonage: roadmap)      │
│  Store: Postgres (or in-memory for dev)                               │
└───────────────────────────────┬──────────────────────────────────────┘
                                │ REST + signed webhooks
                                ▼
                       Telephony provider (Telnyx)
```

## Why a companion?

Twenty app front components run inside a Web Worker in a sandboxed iframe.
They have no DOM and no `RTCPeerConnection`, so a WebRTC SDK cannot run in
them. The browser dialer is therefore a normal page served by the companion
and embedded in the Twenty side panel with an `<iframe allow="microphone">`
(the app requests that permission for the companion origin through
`requestedIframeMediaPermissions`). A "new tab" link is always shown as a
fallback for servers or browsers that do not grant microphone access to the
frame.

The companion also has to receive provider webhooks, hold provider
credentials and write call / text records, none of which belong in a Twenty
app that is meant to install on any server (including ones with logic
functions disabled).

## Trust boundaries

| From → To | Credential | Notes |
|---|---|---|
| Front component → companion | Twenty application access token (short-lived, per user) | Companion verifies it against `TWENTY_API_URL`, optionally pins workspace and application ids, caches the result for 2 minutes by hash |
| Dialer page → companion | HMAC dialer session (10 min) | Minted by `POST /api/session/dialer` after token verification |
| Provider → companion | Provider webhook signature | Verified on the raw body before parsing; events de-duplicated |
| Companion → Twenty | API key (`TWENTY_API_KEY`) | Only writer of the three objects |
| Companion → provider | Provider API key | Only the adapter uses it |
| Anyone → recordings | Signed URL (`exp` + HMAC) | Default lifetime 1 hour |

## Call flows

- **Browser outbound**: the dialer asks `POST /api/calls/check` (do-not-contact
  + calling hours) and only then places the call through the provider's
  WebRTC SDK. The first webhook for that call creates the call row (matched to
  the line by the browser credential's connection).
- **Cell bridge outbound**: the companion rings the rep's cell; when the rep
  answers (answering-machine detection says human, or the rep presses 1) it
  dials the lead from the line's number, optionally plays the recording
  notice, then bridges and records.
- **Inbound**: the companion parks the caller, rings the rep's browser (if a
  standby or dialer page is open), falls back to the rep's cell, then to
  voicemail (the rep's recorded greeting, or a default spoken greeting) and
  records the message.
- After every call the recording is downloaded from the provider into the
  companion's recording store, transcribed (Deepgram, optional), and the
  `phoneCall` record is upserted in Twenty with a signed recording link.

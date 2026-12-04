# Companion HTTP API

The Twenty app's front components call the companion at the base URL set in
the app's `COMPANION_BASE_URL` application variable (non-secret). Every app
request carries `Authorization: Bearer <Twenty application access token>`; the
companion verifies it by asking the configured Twenty server who the token
belongs to (`TWENTY_API_URL`, never a caller-supplied URL), then pins the
workspace and application ids if they are configured.

The browser dialer and standby pages run on the companion origin. They
authenticate with a short-lived HMAC **dialer session** token (header
`X-Dialer-Session`), minted by `POST /api/session/dialer`.

Browser calls are also re-checked server side: when a browser-originated call
first appears in the provider webhooks, the companion runs the same
do-not-contact and calling-hours checks and hangs the call up if either fails.

Error bodies are `{ "error": "<code>", "detail"?: string, "nextAllowedAt"?: ISO }`.

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/healthz` | none | Liveness: `{ ok: true, provider }` |
| POST | `/api/session/dialer` | Twenty token | Body `{ personId?, phone? }` → `{ url, standbyUrl, expiresAt }` (dialer and standby page URLs carrying a session token) |
| GET | `/api/session/resolve` | dialer session | Dialer bootstrap → `{ member, line: { number, displayName }, target: { phone, personId, name } \| null }` |
| POST | `/api/webrtc/token` | dialer session | → `{ token, expiresAt, browserClient, callerNumber }` for the caller's own line only |
| POST | `/api/calls/check` | dialer session or Twenty token | Body `{ to, personId? }` → `{ allowed: true }` or `{ allowed: false, error, nextAllowedAt? }`. Runs do-not-contact + calling hours **before** a browser call is placed |
| POST | `/api/calls/click-to-call` | Twenty token | Cell-bridge call. Body `{ to, personId? }` → `{ callId }` |
| GET | `/api/calls/:id` | Twenty token or dialer session | Call status (own calls only) |
| POST | `/api/calls/:id/end` | dialer session | Browser reports its own hang-up cause |
| GET | `/api/precheck` | Twenty token | Query `phone`, `channel=call\|sms`, `personId?` (or just `personId`: the person's first phone is used) → `{ allowed, error, nextAllowedAt, doNotContact: { allowed, reason? }, callingHours }` for UI notices |
| POST | `/api/sms/send` | Twenty token | Body `{ to, text, personId? }` → `{ message }` |
| GET | `/api/voicemails` | dialer session or Twenty token | Voicemails on the caller's line |
| GET | `/api/voicemails/:id/audio` | dialer session or Twenty token | Audio stream |
| POST | `/api/voicemails/:id/heard` | dialer session or Twenty token | Mark heard |
| GET / PUT / DELETE | `/api/greeting` | dialer session or Twenty token | Caller's voicemail greeting (PUT body: `audio/wav`, 1–60 s, ≤ 4 MB) |
| GET | `/api/greeting/audio/:member` | signed URL (`exp`, `sig`) | Greeting audio for the provider to play (`:member` is an opaque member key) |
| GET | `/api/recordings/:callId` | signed URL (`exp`, `sig`) | Recording audio (this is the URL stored in `phoneCall.recordingUrl`) |
| POST | `/webhooks/:provider` | provider signature | Voice + messaging webhooks for that adapter |
| GET | `/dialer` | dialer session (query `session`) | Browser dialer page (embedded by the Call button) |
| GET | `/standby` | dialer session (query `session`) | Standby page: keeps a browser line registered to take inbound calls |

## Error codes

`missing_token`, `invalid_token`, `wrong_workspace`, `wrong_application`,
`twenty_unreachable`, `no_line`, `no_phone`, `invalid_number`,
`blocked_do_not_contact`, `blocked_opted_out`, `blocked_check_failed`,
`blocked_calling_hours`, `unknown_time_zone`, `self_contact`,
`provider_error`, `not_found`, `forbidden`, `invalid_body`.

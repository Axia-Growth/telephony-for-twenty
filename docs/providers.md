# Provider adapters

All vendor-specific telephony code lives behind one interface,
`ProviderAdapter`, defined in
[`packages/companion/src/providers/types.ts`](../packages/companion/src/providers/types.ts).
The rest of the companion (call state machine, SMS service, voicemail,
recordings, HTTP routes) only sees that interface and the normalized
`ProviderCallEvent` / `ProviderSmsEvent` types. Swapping vendors is a
configuration change (`TELEPHONY_PROVIDER`), not a code change.

## Capability groups

| Group | Methods | Used for |
|---|---|---|
| `calls` | `dial`, `answer`, `hangup`, `bridge`, `speak`, `playAudio`, `gather`, `startRecording`, `stopRecording`, `transfer`, `sendDtmf` | Cell-bridge calls, inbound ringing, voicemail, IVR dial pad |
| `webrtc` | `issueClientToken`, `browserDialTarget` | Browser dialer login and ringing the browser on inbound calls |
| `sms` | `send` | Outbound texts and STOP / HELP / START auto-replies |
| `recordings` | `download` | Pull a finished recording into the companion's own storage |
| `webhooks` | `verify`, `parse` | Signature verification and normalization of every inbound webhook |
| `numbers` | `searchAvailable`, `purchase`, `attachExisting`, `release`, `createBrowserCredential` | `npm run provision` CLI |

Each adapter also ships a small browser client (under
`packages/companion/src/browser/`) implementing the provider-neutral
`BrowserPhone` interface, because every vendor has its own WebRTC SDK.
`WebRtcToken.browserClient` tells the dialer page which one to load.

## Line references

A `PhoneLine` stores vendor ids in `providerRefs`, an opaque string map only
the adapter reads. Telnyx uses `numberId`, `webrtcCredentialId` and
`sipUsername`; deployment-wide ids (Call Control application, messaging
profile, credential connection) come from environment variables.

## Adding a provider

1. Create `packages/companion/src/providers/<id>/` implementing
   `ProviderAdapter`. Keep every HTTP call to the vendor inside that folder.
2. Register it in `packages/companion/src/providers/registry.ts`.
3. Add config keys to `src/config.ts` and `.env.example`.
4. Add a browser client implementing `BrowserPhone`.
5. Add `<id>.test.ts` that runs `providerContractSuite` from
   `src/providers/contract.ts` plus vendor-specific parsing and signature tests.
6. Document setup in the README's provider section.

Open a "Provider adapter" issue first so work is not duplicated.

## Roadmap

| Provider | Status |
|---|---|
| Telnyx | Shipped in 0.1.0 |
| Twilio | Planned (Programmable Voice + Voice JS SDK + Messaging) |
| Vonage | Planned (Voice API + Client SDK + Messages API) |

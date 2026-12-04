# Telephony for Twenty — app

Call and text leads from Person records in your Twenty workspace.

This is the Twenty app half of [Telephony for Twenty](https://github.com/Axia-Growth/telephony-for-twenty).
It adds:

- **Call** and **Text** buttons on Person records.
- A **Phone** tab on Person records: calls and texts in one newest-first thread,
  with voicemail badges, recording links, transcripts, a text composer and a Call button.
- An **Inbox**: *My inbox*, *Unread* and *All conversations* views, linked in the left navigation.
- Three objects: `phoneCall`, `smsMessage` and `conversation` (see
  [docs/data-model.md](https://github.com/Axia-Growth/telephony-for-twenty/blob/main/docs/data-model.md)).
  Each call and text records which provider adapter handled it.

Calls, texts, voicemail, recordings and transcripts are handled by the
**companion**, a small service you host yourself. The companion holds your
telephony provider credentials. This app holds no secrets and ships no logic
functions, so it installs even when logic functions are disabled on your server.

This is an independent community project. It is not affiliated with,
sponsored by or endorsed by Twenty. "Twenty" is used only to say which CRM the
app works with.

## Install

1. Deploy the companion first (see the repository README). Note its public
   https URL, for example `https://phone.example.com`.
2. Build the app with your companion's origin, so Twenty can grant the
   embedded dialer microphone access:

   ```bash
   npm install
   COMPANION_ORIGIN=https://phone.example.com npx twenty dev:build
   ```

3. Install it on your workspace with the Twenty CLI (`npx twenty remote:add`,
   then `npx twenty app:install`; with the newer standalone `twenty` CLI:
   `twenty auth login` then `twenty app install`), or from the marketplace once
   it is listed.
4. In the app's settings, set the **`COMPANION_BASE_URL`** application variable
   to the same URL (`https://phone.example.com`). It is not a secret: front
   components read it in the browser.
5. Approve the microphone permission for the companion origin when Twenty asks.

## Settings

| Name | Kind | Purpose |
|---|---|---|
| `COMPANION_BASE_URL` | Application variable (non-secret) | Where the front components send requests and where the dialer iframe points |
| `COMPANION_ORIGIN` | Build-time environment variable | Origin listed in `requestedIframeMediaPermissions` (microphone for the dialer iframe). Defaults to `https://companion.example.com` |

## Compatibility

- Built and tested against **twenty-sdk 2.43.0**, the minimum supported version
  (`engines.twenty: >=2.43.0`). CI also builds against the latest SDK.
- In-panel calling needs a Twenty server that understands
  `requestedIframeMediaPermissions` (twenty-sdk **2.56** and later). On older
  servers the embedded dialer cannot use the microphone; use the
  **Open dialer in a new tab** link under the dialer, which always works.

## Develop

```bash
npm run typecheck
npm test
npx twenty dev:build
```

Universal identifiers live in `src/constants/universal-identifiers.ts`. They
were generated once for this project; never change one after a release.

## License

MIT

# Contributing

Thanks for helping. This is a community project: issues, docs fixes and new
provider adapters are all welcome.

## Layout

| Path | What |
|---|---|
| `packages/twenty-app` | The Twenty app (objects, Call / Text buttons, Phone tab, Inbox). Published to npm as `telephony-for-twenty`. |
| `packages/companion` | The self-hosted companion service (dialer, standby, voicemail, recordings, transcripts, SMS, webhooks). Not published to npm; run it from source or Docker. |
| `packages/companion/src/providers` | Provider adapters. One folder per vendor. |
| `docs/` | Architecture, data model, API, compliance, provider guide. |

## Development

```bash
npm ci
npm run typecheck
npm test
npm run build
node scripts/scrub-check.mjs
```

Node 22 or newer.

## Rules

- **No real data.** Use `example.com` domains and fictional `+1 555 01xx`
  numbers in code, tests, fixtures and docs. Never commit API keys, tokens,
  recordings or real people's numbers. CI runs `scripts/scrub-check.mjs`.
- **Vendor calls stay in the adapter.** Nothing outside
  `packages/companion/src/providers/<vendor>/` may call a vendor API or parse
  a vendor payload. See [docs/providers.md](docs/providers.md).
- **Compliance checks fail closed.** If a do-not-contact or calling-hours
  check cannot decide, the call or text is blocked. Do not add bypasses.
- **Twenty app identifiers are forever.** Never change an existing
  `universalIdentifier` in `packages/twenty-app/src/constants`; add new ones.
- Keep the Twenty app free of logic functions and secrets so it installs on
  servers with logic functions disabled.

## Releases

Semver, starting at 0.1.0. A maintainer bumps `packages/twenty-app/package.json`,
updates `CHANGELOG.md`, and publishes a GitHub release tagged
`twenty-app-v<version>`; the `Publish Twenty app to npm` workflow publishes
with npm provenance.

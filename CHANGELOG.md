# Changelog

All notable changes to this project are documented here. The project follows
[Semantic Versioning](https://semver.org/).

## [0.1.0] - unreleased

First public version.

- Twenty app: `phoneCall`, `smsMessage` and `conversation` objects with a
  provider-neutral `provider` field; Call and Text buttons on Person records;
  Phone tab; Inbox views and navigation; marketplace metadata.
- Companion: browser dialer and standby pages, cell-bridge click-to-call,
  inbound ringing with cell and voicemail fallback, voicemail greetings and
  inbox, recordings storage with signed URLs, Deepgram transcripts, SMS with
  STOP / HELP / START handling, pluggable fail-closed do-not-contact check,
  calling hours defaulting to 9 AM–8 PM in the lead's local time.
- Provider adapter interface with Telnyx as the first adapter.
- CI, issue templates, npm provenance publish workflow (not yet run).

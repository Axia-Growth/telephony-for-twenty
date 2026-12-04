# Security policy

Please report vulnerabilities privately through
[GitHub security advisories](https://github.com/Axia-Growth/telephony-for-twenty/security/advisories/new),
not in a public issue. Include the affected component (Twenty app, companion,
provider adapter), version, and steps to reproduce. Do not include real
customer data, recordings or credentials.

## Design notes for reviewers

- The Twenty app contains no secrets. It sends the user's short-lived Twenty
  application token to the companion, which verifies it against the
  configured Twenty server (never a caller-supplied URL).
- Provider webhooks are verified (Telnyx: Ed25519 signature over
  `timestamp|body`, stale timestamps rejected) before any processing.
- Recordings and voicemails are served only through short-lived HMAC-signed
  URLs, never from a public bucket.
- Do-not-contact and calling-hours checks fail closed.

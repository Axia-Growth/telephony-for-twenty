# Compliance controls

These controls help operators meet their obligations (for example TCPA, CTIA
messaging guidelines and local calling-time rules). They are not legal advice;
you are responsible for configuring them correctly for your jurisdiction.

## Order of checks

Every outbound call (browser or cell bridge) and every outbound text runs, in
order:

1. The rep must have an active line.
2. The number must normalize to E.164.
3. **Do-not-contact** check (see below). Any error or timeout **blocks**.
4. **Calling hours** in the lead's local time. Unknown time zone **blocks**
   by default.

There is no rep-level override in 0.1.0.

## Calling hours

Default: **9:00 AM to 8:00 PM in the lead's local time**, every day. Start is
inclusive, end is exclusive (8:00 PM itself is outside the window).

| Variable | Default | Meaning |
|---|---|---|
| `CALLING_HOURS_START` | `09:00` | 24-hour local start (inclusive) |
| `CALLING_HOURS_END` | `20:00` | 24-hour local end (exclusive) |
| `CALLING_DAYS` | `1,2,3,4,5,6,7` | ISO weekdays allowed (1 = Monday) |
| `CALLING_HOURS_UNKNOWN_TIME_ZONE` | `block` | `block` or `allow` when the zone cannot be determined |

The lead's time zone comes from, in order: an IANA zone stored on the Twenty
person (optional `timeZone` field, if your workspace has one), then the
number's North American area code. Area codes that span several zones are
treated as unknown unless the person has a zone.

The same window applies to outbound texts. Automatic replies to inbound
STOP / HELP / START messages are always sent.

## Do-not-contact

`DoNotContactCheck` is pluggable
([`src/compliance/types.ts`](../packages/companion/src/compliance/types.ts)).
The default composite runs:

1. The companion's own opt-out list (numbers that texted STOP, or were added
   manually).
2. An optional HTTP check, if `DNC_CHECK_URL` is set: the companion POSTs
   `{ "number": "+15555550123", "channel": "call" | "sms", "personId": "..." }`
   with `Authorization: Bearer $DNC_CHECK_TOKEN` and expects
   `{ "allowed": true }` or `{ "allowed": false, "reason": "..." }` within
   `DNC_CHECK_TIMEOUT_MS` (default 3000). Use it to plug in a national
   registry scrub, your CRM's suppression list, or both.

The composite is wrapped in `failClosed()`: a thrown error, non-2xx response,
malformed body or timeout blocks the contact with `blocked_check_failed`.

## SMS keywords

Inbound messages consisting only of a keyword (case, spacing and punctuation
ignored):

| Keyword(s) | Action | Reply |
|---|---|---|
| STOP, STOPALL, UNSUBSCRIBE, CANCEL, END, QUIT, OPTOUT, REVOKE | Add to opt-out list | One confirmation; nothing else is sent afterwards |
| START, UNSTOP, SUBSCRIBE | Remove from opt-out list | Resubscribe confirmation |
| HELP, INFO | none | Help text with `SMS_BRAND_NAME` and `SMS_HELP_CONTACT` |

## Recording notice

`RECORD_CALLS=true` records calls (dual channel). With
`RECORDING_ANNOUNCEMENT=true` (default) the lead hears a recording notice
before the call is connected. Check whether your jurisdiction requires
all-party consent.

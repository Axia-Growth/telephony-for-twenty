# Data model

The Twenty app adds three custom objects. The companion is their only writer
(through the Twenty REST API, authenticated with an API key that lives only in
the companion's environment). The app's default role makes them read-only for
the front components.

The model is provider-neutral. The `provider` field records which adapter
handled the record (`telnyx` today; `twilio`, `vonage` and others later). No
vendor name appears in any object or field label.

## `phoneCall` (label: Call / Calls)

| Field | Type | Notes |
|---|---|---|
| `name` | TEXT | Summary, e.g. `Outbound call · 3m 12s · Connected` (label identifier) |
| `provider` | TEXT | Adapter id, e.g. `telnyx` |
| `direction` | SELECT | `INBOUND`, `OUTBOUND` |
| `channel` | SELECT | `BROWSER`, `CELL_BRIDGE` |
| `outcome` | SELECT | `COMPLETED`, `REP_NO_ANSWER`, `REP_BUSY`, `REP_VOICEMAIL`, `REP_DECLINED`, `REP_HUNG_UP`, `PROSPECT_NO_ANSWER`, `PROSPECT_BUSY`, `PROSPECT_VOICEMAIL`, `PROSPECT_HUNG_UP`, `VOICEMAIL_LEFT`, `BLOCKED_DO_NOT_CONTACT`, `BLOCKED_CALLING_HOURS`, `FAILED`, `IN_PROGRESS` |
| `startedAt` / `endedAt` | DATE_TIME | |
| `talkSeconds` | NUMBER | |
| `repNumber` | TEXT | The line's number (E.164) |
| `prospectNumber` | TEXT | The lead's number (E.164) |
| `recordingUrl` | LINKS | Short-lived signed companion URL (never a public bucket URL) |
| `isVoicemail` | BOOLEAN | Inbound caller left a voicemail |
| `transcript` | TEXT | Speech-to-text of the recording / voicemail |
| `externalCallId` | TEXT, unique | Companion call id (upsert key) |
| `person` | RELATION → person | Many-to-one, `personId` |
| `rep` | RELATION → workspaceMember | Many-to-one, `repId` |

## `smsMessage` (label: Text / Texts)

| Field | Type | Notes |
|---|---|---|
| `name` | TEXT | Preview (first 80 chars) |
| `provider` | TEXT | Adapter id |
| `direction` | SELECT | `INBOUND`, `OUTBOUND` |
| `status` | SELECT | `QUEUED`, `SENT`, `DELIVERED`, `FAILED`, `RECEIVED`, `BLOCKED` |
| `body` | TEXT | |
| `repNumber` / `prospectNumber` | TEXT | E.164 |
| `sentAt` | DATE_TIME | |
| `keyword` | SELECT | `STOP`, `HELP`, `START` (inbound compliance keywords) |
| `externalMessageId` | TEXT, unique | Companion message id (upsert key) |
| `person` | RELATION → person | `personId` |
| `rep` | RELATION → workspaceMember | `repId` |

## `conversation` (label: Conversation / Conversations)

One row per (line, lead). Powers the Inbox views.

| Field | Type | Notes |
|---|---|---|
| `name` | TEXT | Lead name or number |
| `prospectNumber` | TEXT | |
| `repNumber` | TEXT | |
| `lastActivityAt` | DATE_TIME | |
| `lastChannel` | SELECT | `CALL`, `SMS` |
| `lastPreview` | TEXT | |
| `unread` | BOOLEAN | |
| `externalConversationKey` | TEXT, unique | `<repNumber>:<prospectNumber>` (upsert key) |
| `person` | RELATION → person | `personId` |
| `rep` | RELATION → workspaceMember | `repId` |

Inverse relations are added on `person` (`phoneCalls`, `smsMessages`,
`conversations`) and on `workspaceMember` (`phoneCalls`, `smsMessages`,
`conversations`).

// Friendly text for the companion's error codes (docs/companion-api.md).
// Self-contained so `node --test` can load it directly.

export type CompanionErrorBody = { error?: string; detail?: string; nextAllowedAt?: string | null };

export const FRIENDLY_ERRORS: Record<string, string> = {
  missing_token: 'Your session could not be verified. Reload the page.',
  invalid_token: 'Your session could not be verified. Reload the page.',
  wrong_workspace: 'This companion is configured for a different workspace.',
  wrong_application: 'This companion is configured for a different app install.',
  twenty_unreachable: 'The companion could not reach your workspace to verify you. Try again shortly.',
  no_line: 'No phone line is assigned to you yet. Ask an admin to add one in the companion.',
  no_phone: 'This person has no phone number.',
  invalid_number: "This phone number doesn't look valid.",
  blocked_do_not_contact: 'This number is on the do-not-contact list.',
  blocked_opted_out: 'This person opted out (replied STOP). Contact is blocked.',
  blocked_check_failed: "The do-not-contact check couldn't run, so contact is blocked for safety. Try again shortly.",
  blocked_calling_hours: "It's outside calling hours in this person's local time.",
  unknown_time_zone: "This person's local time can't be determined, so contact is blocked.",
  self_contact: "You can't call or text your own line.",
  provider_error: 'The telephony provider rejected the request.',
  not_found: 'Not found.',
  forbidden: "You don't have access to this.",
  invalid_body: 'The request was incomplete. Check the message and try again.',
};

const formatWhen = (iso: string): string => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
};

/** A one-line message for a failed companion request. */
export const describeCompanionError = (
  status: number,
  body: CompanionErrorBody | null | undefined,
  fallback: string,
): string => {
  const code = body?.error;
  const base = (code && FRIENDLY_ERRORS[code]) || (status === 0 ? "Couldn't reach the companion." : fallback);
  const next = body?.nextAllowedAt ? ` Next allowed: ${formatWhen(body.nextAllowedAt)}.` : '';
  return `${base}${next}`;
};

export type Precheck = {
  doNotContact: { allowed: boolean; reason?: string };
  callingHours: { allowed: boolean; reason?: string; localTime?: string | null; nextAllowedAt?: string | null };
};

/** A human sentence for a precheck that blocks contact, or null when contact is allowed. */
export const precheckNotice = (precheck: Precheck): string | null => {
  if (!precheck.doNotContact.allowed) {
    const reason = precheck.doNotContact.reason;
    return describeCompanionError(403, {
      error:
        reason === 'opted_out' ? 'blocked_opted_out' : reason === 'check_failed' ? 'blocked_check_failed' : 'blocked_do_not_contact',
    }, 'Contact is blocked');
  }
  if (!precheck.callingHours.allowed) {
    return describeCompanionError(403, {
      error: precheck.callingHours.reason === 'unknown_time_zone' ? 'unknown_time_zone' : 'blocked_calling_hours',
      nextAllowedAt: precheck.callingHours.nextAllowedAt ?? null,
    }, 'Outside calling hours');
  }
  return null;
};

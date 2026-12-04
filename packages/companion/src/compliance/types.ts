/**
 * Compliance contracts: the do-not-contact check and the calling-hours policy.
 * Both are consulted before any outbound call is placed and before any
 * outbound text is sent.
 */

import type { E164 } from '../domain/types.js';

export type ContactChannel = 'call' | 'sms';

export interface DoNotContactQuery {
  number: E164;
  channel: ContactChannel;
  /** Twenty person id, when known. */
  personId?: string | null;
}

export type DoNotContactDecision =
  | { allowed: true }
  | {
      allowed: false;
      /**
       * listed        the number is on a do-not-contact list
       * opted_out     the lead replied STOP (or was opted out manually)
       * check_failed  the check errored or timed out: we FAIL CLOSED
       */
      reason: 'listed' | 'opted_out' | 'check_failed';
      detail?: string;
    };

/**
 * Pluggable do-not-contact check. Implementations may throw; callers must
 * wrap them with `failClosed()` (src/compliance/do-not-contact.ts) so an
 * error or timeout blocks the contact instead of allowing it.
 */
export interface DoNotContactCheck {
  readonly name: string;
  check(query: DoNotContactQuery): Promise<DoNotContactDecision>;
}

export interface CallingHoursConfig {
  /** Inclusive start, minutes after local midnight. Default 9:00 AM = 540. */
  startMinute: number;
  /** Exclusive end, minutes after local midnight. Default 8:00 PM = 1200. */
  endMinute: number;
  /** ISO weekdays allowed (1 = Monday ... 7 = Sunday). Default all seven. */
  days: number[];
  /**
   * What to do when the lead's time zone cannot be determined:
   * "block" (default, fail closed) or "allow".
   */
  unknownTimeZone: 'block' | 'allow';
}

export type CallingHoursDecision =
  | { allowed: true; timeZone: string; localTime: string }
  | {
      allowed: false;
      reason: 'outside_hours' | 'unknown_time_zone';
      timeZone: string | null;
      localTime: string | null;
      /** Next instant contact is allowed (ISO), when known. */
      nextAllowedAt: string | null;
    };

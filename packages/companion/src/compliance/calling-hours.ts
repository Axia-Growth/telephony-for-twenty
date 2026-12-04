/**
 * Calling hours: contact a lead only inside a window in the LEAD'S local time.
 *
 * Default window: 9:00 AM (inclusive) to 8:00 PM (exclusive), every day,
 * configurable through CALLING_HOURS_START / CALLING_HOURS_END /
 * CALLING_DAYS (see src/config.ts). There is no per-call override.
 *
 * Zone resolution, in order:
 *   1. `input.timeZone` (e.g. a time-zone field on the Twenty person), if it is
 *      a valid IANA zone;
 *   2. the number's area code / country (src/compliance/time-zones.ts). An area
 *      code that spans zones must be inside the window in EVERY zone;
 *   3. otherwise the zone is unknown: blocked unless the config says "allow".
 */

import type { E164 } from '../domain/types.js';
import { candidateTimeZones } from './time-zones.js';
import type { CallingHoursConfig, CallingHoursDecision } from './types.js';

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** True when `timeZone` is a zone this runtime's Intl knows. */
export function isValidTimeZone(timeZone: string | null | undefined): timeZone is string {
  if (!timeZone || typeof timeZone !== 'string') return false;
  try {
    formatterFor(timeZone);
    return true;
  } catch {
    return false;
  }
}

const WEEKDAYS: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

/** Local ISO weekday and minute-of-day of `at` in `timeZone`. */
export function localClock(at: Date, timeZone: string): { weekday: number; minute: number; hhmm: string } {
  const parts = formatterFor(timeZone).formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const hour = Number(get('hour')) % 24;
  const minute = Number(get('minute'));
  return {
    weekday: WEEKDAYS[get('weekday')] ?? 0,
    minute: hour * 60 + minute,
    hhmm: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
  };
}

function insideWindow(at: Date, zones: string[], config: CallingHoursConfig): boolean {
  return zones.every((tz) => {
    const { weekday, minute } = localClock(at, tz);
    return config.days.includes(weekday) && minute >= config.startMinute && minute < config.endMinute;
  });
}

const MINUTE = 60_000;
const COARSE_STEP = 15 * MINUTE;
const SEARCH_HORIZON = 8 * 24 * 60 * MINUTE;

/** First whole minute at or after `from` that is inside the window in every zone, or null within 8 days. */
export function nextAllowedTime(from: Date, zones: string[], config: CallingHoursConfig): Date | null {
  const start = Math.ceil(from.getTime() / MINUTE) * MINUTE;
  for (let t = start; t <= start + SEARCH_HORIZON; t += COARSE_STEP) {
    if (insideWindow(new Date(t), zones, config)) {
      // Refine to the first allowed minute inside the previous coarse step.
      let first = t;
      for (let r = Math.max(start, t - COARSE_STEP + MINUTE); r < t; r += MINUTE) {
        if (insideWindow(new Date(r), zones, config)) {
          first = r;
          break;
        }
      }
      return new Date(first);
    }
  }
  return null;
}

/** The lead's primary zone from its number (majority zone for a straddling area code). */
export function timeZoneForNumber(number: E164): string | null {
  return candidateTimeZones(number)[0] ?? null;
}

export function checkCallingHours(
  input: { number: E164; timeZone?: string | null; now?: Date },
  config: CallingHoursConfig,
): CallingHoursDecision {
  const now = input.now ?? new Date();
  const zones = isValidTimeZone(input.timeZone) ? [input.timeZone] : candidateTimeZones(input.number);

  if (zones.length === 0) {
    if (config.unknownTimeZone === 'allow') return { allowed: true, timeZone: 'unknown', localTime: '' };
    return { allowed: false, reason: 'unknown_time_zone', timeZone: null, localTime: null, nextAllowedAt: null };
  }

  const primary = zones[0];
  const localTime = localClock(now, primary).hhmm;
  if (insideWindow(now, zones, config)) return { allowed: true, timeZone: primary, localTime };

  const next = nextAllowedTime(now, zones, config);
  return {
    allowed: false,
    reason: 'outside_hours',
    timeZone: primary,
    localTime,
    nextAllowedAt: next ? next.toISOString() : null,
  };
}

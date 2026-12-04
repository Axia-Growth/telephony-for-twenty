import { describe, expect, it } from 'vitest';

import { DEFAULT_CALLING_HOURS } from '../config.js';
import { checkCallingHours, nextAllowedTime, timeZoneForNumber } from './calling-hours.js';
import { candidateTimeZones } from './time-zones.js';
import type { CallingHoursConfig } from './types.js';

// 555-01xx numbers are reserved for fiction; the area codes carry the zone.
const NEW_YORK = '+12125550100';
const FLORIDA_PANHANDLE = '+18505550100'; // spans Central and Eastern
const PHOENIX = '+16025550100'; // no DST
const UNKNOWN = '+15555550100'; // 555 is not an assigned area code

const at = (iso: string) => new Date(iso);
const cfg = DEFAULT_CALLING_HOURS;

describe('default calling hours (9:00 AM - 8:00 PM lead local)', () => {
  it('defaults to 09:00-20:00 every day, unknown zone blocked', () => {
    expect(cfg).toEqual({ startMinute: 540, endMinute: 1200, days: [1, 2, 3, 4, 5, 6, 7], unknownTimeZone: 'block' });
  });

  // 2026-01-15 is a Thursday; New York is UTC-5 in January.
  it('blocks 8:59 AM', () => {
    const d = checkCallingHours({ number: NEW_YORK, now: at('2026-01-15T13:59:00Z') }, cfg);
    expect(d).toMatchObject({ allowed: false, reason: 'outside_hours', timeZone: 'America/New_York', localTime: '08:59' });
    if (!d.allowed) expect(d.nextAllowedAt).toBe('2026-01-15T14:00:00.000Z');
  });

  it('allows 9:00 AM (start is inclusive)', () => {
    expect(checkCallingHours({ number: NEW_YORK, now: at('2026-01-15T14:00:00Z') }, cfg)).toEqual({
      allowed: true,
      timeZone: 'America/New_York',
      localTime: '09:00',
    });
  });

  it('allows 7:59 PM', () => {
    expect(checkCallingHours({ number: NEW_YORK, now: at('2026-01-16T00:59:00Z') }, cfg).allowed).toBe(true);
  });

  it('blocks 8:00 PM (end is exclusive) and points at 9:00 AM next day', () => {
    const d = checkCallingHours({ number: NEW_YORK, now: at('2026-01-16T01:00:00Z') }, cfg);
    expect(d).toMatchObject({ allowed: false, reason: 'outside_hours', localTime: '20:00' });
    if (!d.allowed) expect(d.nextAllowedAt).toBe('2026-01-16T14:00:00.000Z');
  });

  it('follows daylight saving time from the IANA zone', () => {
    // July: New York is UTC-4, so 9:00 AM local is 13:00Z.
    expect(checkCallingHours({ number: NEW_YORK, now: at('2026-07-15T12:59:00Z') }, cfg).allowed).toBe(false);
    expect(checkCallingHours({ number: NEW_YORK, now: at('2026-07-15T13:00:00Z') }, cfg).allowed).toBe(true);
    // DST starts 2026-03-08 at 2 AM; 9:00 AM that day is already EDT (13:00Z).
    expect(checkCallingHours({ number: NEW_YORK, now: at('2026-03-08T13:00:00Z') }, cfg).allowed).toBe(true);
    expect(checkCallingHours({ number: NEW_YORK, now: at('2026-03-08T12:59:00Z') }, cfg).allowed).toBe(false);
  });

  it('handles zones without DST', () => {
    // Phoenix is UTC-7 all year.
    expect(checkCallingHours({ number: PHOENIX, now: at('2026-07-15T15:59:00Z') }, cfg).allowed).toBe(false);
    expect(checkCallingHours({ number: PHOENIX, now: at('2026-07-15T16:00:00Z') }, cfg).allowed).toBe(true);
  });
});

describe('area codes that span two zones', () => {
  it('lists every zone, majority first', () => {
    expect(candidateTimeZones(FLORIDA_PANHANDLE)).toEqual(['America/Chicago', 'America/New_York']);
    expect(timeZoneForNumber(FLORIDA_PANHANDLE)).toBe('America/Chicago');
  });

  it('requires the window in every zone when the lead zone is unknown', () => {
    // 14:30Z in January: Eastern 9:30 AM but Central 8:30 AM.
    const d = checkCallingHours({ number: FLORIDA_PANHANDLE, now: at('2026-01-15T14:30:00Z') }, cfg);
    expect(d.allowed).toBe(false);
    if (!d.allowed) expect(d.nextAllowedAt).toBe('2026-01-15T15:00:00.000Z');
    // 01:00Z: Central 7:00 PM but Eastern 8:00 PM.
    expect(checkCallingHours({ number: FLORIDA_PANHANDLE, now: at('2026-01-16T01:00:00Z') }, cfg).allowed).toBe(false);
  });

  it("uses the person's own time zone when it is provided", () => {
    const d = checkCallingHours(
      { number: FLORIDA_PANHANDLE, timeZone: 'America/New_York', now: at('2026-01-15T14:30:00Z') },
      cfg,
    );
    expect(d).toEqual({ allowed: true, timeZone: 'America/New_York', localTime: '09:30' });
  });

  it('ignores an invalid person time zone and falls back to the number', () => {
    const d = checkCallingHours({ number: NEW_YORK, timeZone: 'Not/AZone', now: at('2026-01-15T14:30:00Z') }, cfg);
    expect(d).toMatchObject({ allowed: true, timeZone: 'America/New_York' });
  });
});

describe('unknown time zone', () => {
  it('blocks by default (fail closed)', () => {
    expect(checkCallingHours({ number: UNKNOWN, now: at('2026-01-15T17:00:00Z') }, cfg)).toEqual({
      allowed: false,
      reason: 'unknown_time_zone',
      timeZone: null,
      localTime: null,
      nextAllowedAt: null,
    });
  });

  it('blocks unmapped international numbers', () => {
    expect(checkCallingHours({ number: '+61255550100', now: at('2026-01-15T01:00:00Z') }, cfg).allowed).toBe(false);
  });

  it('allows when configured to', () => {
    const allow: CallingHoursConfig = { ...cfg, unknownTimeZone: 'allow' };
    expect(checkCallingHours({ number: UNKNOWN, now: at('2026-01-15T17:00:00Z') }, allow).allowed).toBe(true);
  });

  it('resolves single-zone countries', () => {
    expect(timeZoneForNumber('+442079460000')).toBe('Europe/London');
  });
});

describe('configurable window and days', () => {
  it('honours a custom window', () => {
    const wide: CallingHoursConfig = { ...cfg, startMinute: 8 * 60, endMinute: 21 * 60 };
    expect(checkCallingHours({ number: NEW_YORK, now: at('2026-01-15T13:30:00Z') }, wide).allowed).toBe(true);
    expect(checkCallingHours({ number: NEW_YORK, now: at('2026-01-16T01:30:00Z') }, wide).allowed).toBe(true);
    expect(checkCallingHours({ number: NEW_YORK, now: at('2026-01-16T02:00:00Z') }, wide).allowed).toBe(false);
  });

  it('honours allowed weekdays and finds the next allowed day', () => {
    const weekdays: CallingHoursConfig = { ...cfg, days: [1, 2, 3, 4, 5] };
    // Saturday 2026-01-17, noon in New York.
    const d = checkCallingHours({ number: NEW_YORK, now: at('2026-01-17T17:00:00Z') }, weekdays);
    expect(d.allowed).toBe(false);
    if (!d.allowed) expect(d.nextAllowedAt).toBe('2026-01-19T14:00:00.000Z');
  });

  it('returns null when nothing is allowed within the search horizon', () => {
    expect(nextAllowedTime(at('2026-01-15T00:00:00Z'), ['America/New_York'], { ...cfg, days: [] })).toBeNull();
  });
});

/**
 * Phone number normalization. Provider-neutral and dependency-free.
 */

import type { E164 } from './types.js';

const E164_DIGITS = /^[1-9]\d{7,14}$/;

/**
 * Normalize a phone number to E.164.
 *
 * Accepts an E.164 string ("+15555550100"), a number with formatting
 * ("(555) 555-0100", "1-555-555-0100") or an international number written
 * with a "00" prefix. Bare national numbers are interpreted in
 * `defaultCountryCallingCode` (default "1", NANP): for NANP a 10-digit number,
 * or 11 digits starting with 1. Returns null for anything that cannot be a
 * valid E.164 number.
 */
export function toE164(raw: string | null | undefined, defaultCountryCallingCode = '1'): E164 | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  // Reject letters (vanity numbers and junk) rather than silently dropping them.
  if (/[a-z]/i.test(trimmed.replace(/(ext|x)\.?\s*\d+$/i, ''))) return null;
  const withoutExt = trimmed.replace(/(ext|x)\.?\s*\d+$/i, '');

  if (withoutExt.startsWith('+')) {
    const digits = withoutExt.slice(1).replace(/\D/g, '');
    return E164_DIGITS.test(digits) ? `+${digits}` : null;
  }

  let digits = withoutExt.replace(/\D/g, '');
  if (digits.startsWith('00')) {
    digits = digits.slice(2);
    return E164_DIGITS.test(digits) ? `+${digits}` : null;
  }

  const cc = defaultCountryCallingCode.replace(/\D/g, '') || '1';
  if (cc === '1') {
    if (digits.length === 10) digits = `1${digits}`;
    if (digits.length !== 11 || !digits.startsWith('1')) return null;
    // NANP: area code and exchange both start with 2-9.
    return /^1[2-9]\d{2}[2-9]\d{6}$/.test(digits) ? `+${digits}` : null;
  }

  // Other countries: strip a national trunk prefix "0" and prepend the code,
  // unless the digits already start with the country code.
  const national = digits.startsWith(cc) && digits.length > cc.length + 6 ? digits.slice(cc.length) : digits.replace(/^0+/, '');
  const full = `${cc}${national}`;
  return E164_DIGITS.test(full) ? `+${full}` : null;
}

/** True when both values normalize to the same E.164 number. */
export function isSameNumber(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = toE164(a);
  const y = toE164(b);
  return x !== null && x === y;
}

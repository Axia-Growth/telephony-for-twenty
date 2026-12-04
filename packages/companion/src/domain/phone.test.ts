import { describe, expect, it } from 'vitest';

import { isSameNumber, toE164 } from './phone.js';

describe('toE164', () => {
  it.each([
    ['+15555550100', '+15555550100'],
    ['+1 (555) 555-0100', '+15555550100'],
    ['(555) 555-0100', '+15555550100'],
    ['555.555.0100', '+15555550100'],
    ['1-555-555-0100', '+15555550100'],
    ['15555550100', '+15555550100'],
    ['+44 20 7946 0000', '+442079460000'],
    ['0044 20 7946 0000', '+442079460000'],
    ['555-555-0100 x12', '+15555550100'],
  ])('normalizes %s', (raw, expected) => {
    expect(toE164(raw)).toBe(expected);
  });

  it.each([null, undefined, '', '   ', '12345', '+0123456789', '055 555 0100', '1555555010', '1-800-FLOWERS', '+1555'])(
    'rejects %s',
    (raw) => {
      expect(toE164(raw as string | null | undefined)).toBeNull();
    },
  );

  it('rejects NANP numbers whose exchange starts with 0 or 1', () => {
    expect(toE164('5551550100')).toBeNull();
  });

  it('uses a non-NANP default country code with a trunk prefix', () => {
    expect(toE164('020 7946 0000', '44')).toBe('+442079460000');
    expect(toE164('442079460000', '44')).toBe('+442079460000');
  });
});

describe('isSameNumber', () => {
  it('compares normalized forms', () => {
    expect(isSameNumber('(555) 555-0100', '+15555550100')).toBe(true);
    expect(isSameNumber('+15555550100', '+15555550101')).toBe(false);
    expect(isSameNumber(null, null)).toBe(false);
    expect(isSameNumber('junk', 'junk')).toBe(false);
  });
});

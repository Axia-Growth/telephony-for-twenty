import { describe, expect, it } from 'vitest';

import { classifyKeyword, keywordReply } from './keywords.js';

describe('classifyKeyword', () => {
  it.each(['STOP', 'stop', ' Stop. ', 'STOP ALL', 'stopall', 'Unsubscribe', 'cancel', 'END', 'quit', 'opt-out', 'OPT OUT', 'revoke', 'STOP!'])(
    '%s is STOP',
    (t) => expect(classifyKeyword(t)).toBe('STOP'),
  );
  it.each(['START', 'start', 'Unstop', 'subscribe'])('%s is START', (t) => expect(classifyKeyword(t)).toBe('START'));
  it.each(['HELP', 'help?', 'Info'])('%s is HELP', (t) => expect(classifyKeyword(t)).toBe('HELP'));
  it.each(['please stop texting me', 'stop it now', 'yes', 'hello', '', '   ', '!!!', null, undefined])('%s is not a keyword', (t) =>
    expect(classifyKeyword(t as string)).toBeNull(),
  );
});

describe('keywordReply', () => {
  const brand = { brandName: 'Example Co', helpContact: 'support@example.com' };
  it('builds replies with the brand and help contact', () => {
    expect(keywordReply('STOP', brand)).toMatch(/unsubscribed from Example Co texts.*Reply START/);
    expect(keywordReply('START', brand)).toMatch(/resubscribed to Example Co/);
    expect(keywordReply('HELP', brand)).toBe('Example Co: msg & data rates may apply. Reply STOP to unsubscribe. Help: support@example.com');
    expect(keywordReply('HELP', { brandName: '', helpContact: '' })).toBe('Our team: msg & data rates may apply. Reply STOP to unsubscribe.');
  });
});

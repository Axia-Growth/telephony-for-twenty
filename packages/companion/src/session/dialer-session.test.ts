import { describe, expect, it } from 'vitest';

import { mintDialerSession, verifyDialerSession } from './dialer-session.js';

const secret = 'x'.repeat(40);
const base = { memberId: 'm1', workspaceId: 'w1', lineId: 'l1', phone: '+12125550123' };

describe('dialer session', () => {
  it('round-trips a valid token', () => {
    const { token } = mintDialerSession(base, { secret, now: () => 1_000_000 });
    expect(verifyDialerSession(token, { secret, now: () => 1_000_000 + 1000 })).toMatchObject(base);
  });
  it('rejects an expired token', () => {
    const { token } = mintDialerSession(base, { secret, now: () => 0, ttlSecs: 60 });
    expect(verifyDialerSession(token, { secret, now: () => 61_000 })).toBeNull();
  });
  it('rejects a tampered payload or wrong secret', () => {
    const { token } = mintDialerSession(base, { secret });
    const [, sig] = token.split('.');
    const forged = `${Buffer.from(JSON.stringify({ ...base, memberId: 'm2', exp: 9e9 })).toString('base64url')}.${sig}`;
    expect(verifyDialerSession(forged, { secret })).toBeNull();
    expect(verifyDialerSession(token, { secret: 'y'.repeat(40) })).toBeNull();
    expect(verifyDialerSession('garbage', { secret })).toBeNull();
    expect(verifyDialerSession(null, { secret })).toBeNull();
  });
});

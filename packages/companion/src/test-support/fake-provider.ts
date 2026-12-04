/** Recording fake ProviderAdapter for tests. */

import type { ProviderAdapter, ProviderEvent, WebhookVerification } from '../providers/types.js';

export interface FakeProvider extends ProviderAdapter {
  log: Array<{ op: string; args: unknown[] }>;
  failNext: Set<string>;
  verifyResult: WebhookVerification;
  parseResult: ProviderEvent | null;
  browserTarget: string | null;
}

export function createFakeProvider(): FakeProvider {
  let legSeq = 0;
  const p = {} as FakeProvider;
  const rec =
    (op: string, result?: () => unknown) =>
    async (...args: unknown[]) => {
      p.log.push({ op, args });
      if (p.failNext.has(op)) {
        p.failNext.delete(op);
        throw new Error(`${op} failed`);
      }
      return result?.();
    };
  Object.assign(p, {
    id: 'fake',
    displayName: 'Fake',
    log: [],
    failNext: new Set<string>(),
    verifyResult: { ok: true },
    parseResult: null,
    browserTarget: 'sip:rep1@sip.example.com',
    calls: {
      dial: rec('dial', () => ({ legId: `leg-${++legSeq}` })),
      answer: rec('answer'),
      hangup: rec('hangup'),
      bridge: rec('bridge'),
      speak: rec('speak'),
      playAudio: rec('playAudio'),
      gather: rec('gather'),
      startRecording: rec('startRecording'),
      stopRecording: rec('stopRecording'),
      transfer: rec('transfer'),
      sendDtmf: rec('sendDtmf'),
    },
    webrtc: {
      issueClientToken: rec('issueClientToken', () => ({ token: 'fake-token', expiresAt: '2030-01-01T00:00:00.000Z', browserClient: 'fake' })),
      browserDialTarget: () => p.browserTarget,
    },
    sms: { send: rec('smsSend', () => ({ providerMessageId: `pm-${++legSeq}`, status: 'queued' })) },
    recordings: { download: rec('download', () => ({ bytes: new Uint8Array([9, 9]), contentType: 'audio/mpeg' })) },
    webhooks: {
      verify: async () => p.verifyResult,
      parse: () => p.parseResult,
    },
    numbers: {
      searchAvailable: rec('searchAvailable', () => []),
      purchase: rec('purchase', () => ({ number: '+15555550150', providerRefs: { numberId: 'n1' } })),
      attachExisting: rec('attachExisting', () => ({ number: '+15555550150', providerRefs: { numberId: 'n1' } })),
      release: rec('release'),
      createBrowserCredential: rec('createBrowserCredential', () => ({ sipUsername: 'rep1' })),
    },
  });
  return p;
}

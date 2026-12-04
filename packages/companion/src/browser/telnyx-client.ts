/** Telnyx implementation of BrowserPhoneClient (@telnyx/webrtc). */

import { TelnyxRTC } from '@telnyx/webrtc';

import type { BrowserCall, BrowserCallState, BrowserPhoneClient, ClientFactory, ClientStatus } from './client.js';

type TelnyxCall = {
  id: string;
  state: string;
  direction: string;
  cause?: string;
  options: { remoteCallerName?: string; remoteCallerNumber?: string; destinationNumber?: string };
  answer(): Promise<void>;
  hangup(): Promise<void>;
  muteAudio(): void;
  unmuteAudio(): void;
  dtmf(d: string): void;
};

const mapState = (s: string): BrowserCallState | null => {
  if (s === 'ringing') return 'ringing';
  if (s === 'new' || s === 'trying' || s === 'requesting' || s === 'early' || s === 'answering' || s === 'recovering') return 'connecting';
  if (s === 'active' || s === 'held') return 'active';
  if (s === 'hangup' || s === 'destroy' || s === 'purge') return 'ended';
  return null;
};

export const createTelnyxClient: ClientFactory = ({ token, remoteAudio }) => {
  const rtc = new TelnyxRTC({ login_token: token });
  (rtc as unknown as { remoteElement: HTMLMediaElement }).remoteElement = remoteAudio;
  const wrappers = new Map<string, { call: BrowserCall; listeners: Array<(s: BrowserCallState, c: string | null) => void>; last: BrowserCallState | null }>();
  let incomingCb: ((c: BrowserCall) => void) | null = null;
  let statusCb: ((s: ClientStatus, d: string | null) => void) | null = null;

  const wrap = (raw: TelnyxCall): { call: BrowserCall; listeners: Array<(s: BrowserCallState, c: string | null) => void>; last: BrowserCallState | null } => {
    const existing = wrappers.get(raw.id);
    if (existing) return existing;
    const entry = {
      listeners: [] as Array<(s: BrowserCallState, c: string | null) => void>,
      last: null as BrowserCallState | null,
      call: {
        direction: raw.direction === 'inbound' ? 'inbound' : 'outbound',
        remoteNumber: raw.options.remoteCallerNumber ?? raw.options.destinationNumber ?? null,
        remoteName: raw.options.remoteCallerName ?? null,
        answer: () => raw.answer(),
        hangup: () => raw.hangup(),
        setMuted: (m: boolean) => (m ? raw.muteAudio() : raw.unmuteAudio()),
        sendDtmf: (d: string) => raw.dtmf(d),
        onStateChange: (cb: (s: BrowserCallState, c: string | null) => void) => {
          entry.listeners.push(cb);
        },
      } as BrowserCall,
    };
    wrappers.set(raw.id, entry);
    return entry;
  };

  rtc.on('telnyx.ready', () => statusCb?.('ready', null));
  rtc.on('telnyx.error', (e: unknown) => statusCb?.('error', e instanceof Error ? e.message : 'connection error'));
  rtc.on('telnyx.socket.close', () => statusCb?.('disconnected', null));
  rtc.on('telnyx.notification', (n: { type?: string; call?: TelnyxCall }) => {
    if (n.type !== 'callUpdate' || !n.call) return;
    const isNew = !wrappers.has(n.call.id);
    const entry = wrap(n.call);
    const state = mapState(n.call.state);
    if (isNew && entry.call.direction === 'inbound' && state === 'ringing') incomingCb?.(entry.call);
    if (state && state !== entry.last) {
      entry.last = state;
      for (const l of entry.listeners) l(state, state === 'ended' ? n.call.cause ?? null : null);
      if (state === 'ended') wrappers.delete(n.call.id);
    }
  });

  const client: BrowserPhoneClient = {
    async connect() {
      await rtc.connect();
    },
    disconnect() {
      rtc.disconnect();
    },
    call(to, callerNumber) {
      const raw = rtc.newCall({ destinationNumber: to, callerNumber, audio: true, video: false, remoteElement: remoteAudio }) as unknown as TelnyxCall;
      return wrap(raw).call;
    },
    onIncoming(cb) {
      incomingCb = cb;
    },
    onStatus(cb) {
      statusCb = cb;
    },
  };
  return client;
};

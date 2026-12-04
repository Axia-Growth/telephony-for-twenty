/**
 * Provider-neutral browser phone client. The dialer and standby pages only
 * use this interface; each provider ships one implementation, chosen by the
 * `browserClient` value the companion returns with the WebRTC token.
 */

export type BrowserCallState = 'ringing' | 'connecting' | 'active' | 'ended';

export interface BrowserCall {
  readonly direction: 'inbound' | 'outbound';
  readonly remoteNumber: string | null;
  readonly remoteName: string | null;
  answer(): Promise<void>;
  hangup(): Promise<void>;
  setMuted(muted: boolean): void;
  sendDtmf(digit: string): void;
  onStateChange(cb: (state: BrowserCallState, cause: string | null) => void): void;
}

export type ClientStatus = 'ready' | 'disconnected' | 'error';

export interface BrowserPhoneClient {
  connect(): Promise<void>;
  disconnect(): void;
  /** Place a call to `to` (E.164) showing `callerNumber` (the line's own number). */
  call(to: string, callerNumber: string): BrowserCall;
  onIncoming(cb: (call: BrowserCall) => void): void;
  onStatus(cb: (status: ClientStatus, detail: string | null) => void): void;
}

export interface ClientOptions {
  token: string;
  remoteAudio: HTMLAudioElement;
}

export type ClientFactory = (opts: ClientOptions) => BrowserPhoneClient;

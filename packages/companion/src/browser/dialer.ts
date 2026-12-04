/**
 * Browser dialer page (/dialer), embedded by the Twenty Call button.
 * Every call is pre-checked by POST /api/calls/check (do-not-contact +
 * calling hours) before it is placed; the server re-checks when the call
 * appears in the provider webhooks.
 */

import { $, api, describeError, formatTimer, setStatus } from './api.js';
import type { BrowserCall, BrowserPhoneClient } from './client.js';
import { BROWSER_CLIENTS } from './registry.js';

interface Resolve {
  line: { number: string; displayName: string | null };
  target: { phone: string | null; personId: string | null; name: string | null } | null;
}

const status = $('status');
const numberInput = $<HTMLInputElement>('number');
const callBtn = $<HTMLButtonElement>('call');
const hangupBtn = $<HTMLButtonElement>('hangup');
const muteBtn = $<HTMLButtonElement>('mute');
const pad = $('pad');
const timer = $('timer');

let client: BrowserPhoneClient | null = null;
let callerNumber = '';
let personId: string | null = null;
let current: BrowserCall | null = null;
let timerHandle: number | undefined;

function inCall(on: boolean) {
  callBtn.hidden = on;
  hangupBtn.hidden = !on;
  muteBtn.hidden = !on;
  pad.hidden = !on;
  numberInput.disabled = on;
  if (!on) {
    window.clearInterval(timerHandle);
    muteBtn.setAttribute('aria-pressed', 'false');
    muteBtn.textContent = 'Mute';
  }
}

function track(call: BrowserCall) {
  current = call;
  inCall(true);
  call.onStateChange((state, cause) => {
    if (state === 'connecting') setStatus(status, 'Calling…');
    if (state === 'ringing') setStatus(status, 'Ringing…');
    if (state === 'active') {
      setStatus(status, 'Connected', 'ok');
      const started = Date.now();
      timerHandle = window.setInterval(() => (timer.textContent = formatTimer(Math.round((Date.now() - started) / 1000))), 1000);
    }
    if (state === 'ended') {
      setStatus(status, cause ? `Call ended (${cause})` : 'Call ended');
      current = null;
      inCall(false);
    }
  });
}

async function placeCall() {
  if (!client || current) return;
  const to = numberInput.value.trim();
  if (!to) return setStatus(status, 'Enter a number to call.', 'error');
  callBtn.disabled = true;
  setStatus(status, 'Checking…');
  try {
    const check = await api<{ allowed: boolean; number: string }>('/api/calls/check', { method: 'POST', body: JSON.stringify({ to, personId }) });
    track(client.call(check.number, callerNumber));
  } catch (err) {
    setStatus(status, describeError(err), 'error');
  } finally {
    callBtn.disabled = false;
  }
}

function showIncoming(call: BrowserCall) {
  const box = $('incoming');
  $('incoming-from').textContent = [call.remoteName, call.remoteNumber].filter(Boolean).join(' · ') || 'Unknown caller';
  box.hidden = false;
  $('answer').onclick = async () => {
    box.hidden = true;
    track(call);
    await call.answer();
  };
  $('decline').onclick = async () => {
    box.hidden = true;
    await call.hangup();
  };
  call.onStateChange((s) => {
    if (s === 'ended') box.hidden = true;
  });
}

async function start() {
  try {
    const info = await api<Resolve>('/api/session/resolve');
    callerNumber = info.line.number;
    personId = info.target?.personId ?? null;
    $('line').textContent = `Calling from ${info.line.number}`;
    if (info.target) {
      $('target').textContent = info.target.name ?? '';
      if (info.target.phone) numberInput.value = info.target.phone;
    }
    const tok = await api<{ token: string; browserClient: string }>('/api/webrtc/token', { method: 'POST' });
    const factory = BROWSER_CLIENTS[tok.browserClient];
    if (!factory) throw new Error(`No browser client for provider "${tok.browserClient}"`);
    client = factory({ token: tok.token, remoteAudio: $<HTMLAudioElement>('remote') });
    client.onStatus((s, detail) => {
      if (s === 'ready') {
        callBtn.disabled = false;
        setStatus(status, 'Ready', 'ok');
      } else {
        callBtn.disabled = true;
        setStatus(status, s === 'error' ? `Phone connection error${detail ? `: ${detail}` : ''}` : 'Phone disconnected. Reload to reconnect.', 'error');
      }
    });
    client.onIncoming(showIncoming);
    await client.connect();
  } catch (err) {
    setStatus(status, describeError(err), 'error');
  }
}

callBtn.onclick = placeCall;
numberInput.onkeydown = (e) => {
  if (e.key === 'Enter') void placeCall();
};
hangupBtn.onclick = () => void current?.hangup();
muteBtn.onclick = () => {
  const muted = muteBtn.getAttribute('aria-pressed') !== 'true';
  current?.setMuted(muted);
  muteBtn.setAttribute('aria-pressed', String(muted));
  muteBtn.textContent = muted ? 'Unmute' : 'Mute';
};
pad.onclick = (e) => {
  const digit = (e.target as HTMLElement).dataset.digit;
  if (digit) current?.sendDtmf(digit);
};

void start();

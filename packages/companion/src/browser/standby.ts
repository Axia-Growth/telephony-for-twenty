/**
 * Standby page (/standby): keeps the rep's browser line registered so
 * inbound calls ring here, lists voicemails, and records the rep's own
 * voicemail greeting.
 */

import { $, api, describeError, session, setStatus } from './api.js';
import type { BrowserCall, BrowserPhoneClient } from './client.js';
import { BROWSER_CLIENTS } from './registry.js';
import { downsample, encodeWav } from './wav.js';

const status = $('status');
let client: BrowserPhoneClient | null = null;
let current: BrowserCall | null = null;

function ringTone(on: boolean) {
  document.title = on ? '📞 Incoming call' : 'Standby';
}

function showIncoming(call: BrowserCall) {
  const box = $('incoming');
  $('incoming-from').textContent = [call.remoteName, call.remoteNumber].filter(Boolean).join(' · ') || 'Unknown caller';
  box.hidden = false;
  ringTone(true);
  if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
    new Notification('Incoming call', { body: $('incoming-from').textContent ?? '' });
  }
  $('answer').onclick = async () => {
    box.hidden = true;
    ringTone(false);
    current = call;
    $('in-call').hidden = false;
    await call.answer();
  };
  $('decline').onclick = async () => {
    box.hidden = true;
    ringTone(false);
    await call.hangup();
  };
  call.onStateChange((s) => {
    if (s === 'active') setStatus(status, 'On a call', 'ok');
    if (s === 'ended') {
      box.hidden = true;
      ringTone(false);
      $('in-call').hidden = true;
      current = null;
      setStatus(status, 'Ready for calls', 'ok');
      void loadVoicemails();
    }
  });
}

async function connectPhone() {
  try {
    const tok = await api<{ token: string; browserClient: string }>('/api/webrtc/token', { method: 'POST' });
    const factory = BROWSER_CLIENTS[tok.browserClient];
    if (!factory) throw new Error(`No browser client for provider "${tok.browserClient}"`);
    client = factory({ token: tok.token, remoteAudio: $<HTMLAudioElement>('remote') });
    client.onStatus((s, detail) => {
      if (s === 'ready') setStatus(status, 'Ready for calls', 'ok');
      else setStatus(status, s === 'error' ? `Phone connection error${detail ? `: ${detail}` : ''}` : 'Disconnected. Reload to reconnect.', 'error');
    });
    client.onIncoming(showIncoming);
    await client.connect();
    if ('Notification' in window && Notification.permission === 'default') void Notification.requestPermission();
  } catch (err) {
    setStatus(status, describeError(err), 'error');
  }
}

interface Voicemail {
  id: string;
  from: string;
  personName: string | null;
  receivedAt: string;
  durationSeconds: number | null;
  heard: boolean;
  transcript: string | null;
  hasAudio: boolean;
}

async function playVoicemail(id: string, li: HTMLElement) {
  const res = await fetch(`/api/voicemails/${encodeURIComponent(id)}/audio`, { headers: { 'X-Dialer-Session': session() } });
  if (!res.ok) return;
  const audio = document.createElement('audio');
  audio.controls = true;
  audio.src = URL.createObjectURL(await res.blob());
  li.appendChild(audio);
  void audio.play();
  await api(`/api/voicemails/${encodeURIComponent(id)}/heard`, { method: 'POST' }).catch(() => undefined);
  li.classList.remove('unheard');
}

async function loadVoicemails() {
  const ul = $('voicemails');
  try {
    const { items } = await api<{ items: Voicemail[] }>('/api/voicemails');
    ul.replaceChildren();
    if (items.length === 0) {
      const li = document.createElement('li');
      li.className = 'muted';
      li.textContent = 'No voicemails.';
      ul.appendChild(li);
      return;
    }
    for (const vm of items) {
      const li = document.createElement('li');
      if (!vm.heard) li.classList.add('unheard');
      const head = document.createElement('div');
      head.textContent = `${vm.personName ?? vm.from} · ${new Date(vm.receivedAt).toLocaleString()}${vm.durationSeconds ? ` · ${vm.durationSeconds}s` : ''}`;
      li.appendChild(head);
      if (vm.transcript) {
        const t = document.createElement('div');
        t.className = 'muted';
        t.textContent = vm.transcript;
        li.appendChild(t);
      }
      if (vm.hasAudio) {
        const play = document.createElement('button');
        play.textContent = 'Play';
        play.onclick = () => {
          play.remove();
          void playVoicemail(vm.id, li);
        };
        li.appendChild(play);
      }
      ul.appendChild(li);
    }
  } catch (err) {
    ul.textContent = describeError(err);
  }
}

// ── greeting recorder ──────────────────────────────────────────────────
const MAX_GREETING_SECS = 60;
const TARGET_RATE = 16000;
let stopRecording: (() => Promise<Uint8Array>) | null = null;

async function loadGreeting() {
  const el = $('greeting');
  try {
    const { greeting } = await api<{ greeting: { durationSeconds: number; updatedAt: string } | null }>('/api/greeting');
    el.textContent = greeting ? `Your recorded greeting (${Math.round(greeting.durationSeconds)}s) plays to callers.` : 'Callers hear the default greeting.';
    $('revert').hidden = !greeting;
  } catch (err) {
    el.textContent = describeError(err);
  }
}

async function startRecording() {
  const gs = $('greeting-status');
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const ctx = new AudioContext();
    const source = ctx.createMediaStreamSource(stream);
    const proc = ctx.createScriptProcessor(4096, 1, 1);
    const chunks: Float32Array[] = [];
    proc.onaudioprocess = (e) => chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
    source.connect(proc);
    proc.connect(ctx.destination);
    const auto = window.setTimeout(() => void finish(), MAX_GREETING_SECS * 1000);
    setStatus(gs, `Recording… (up to ${MAX_GREETING_SECS}s)`);
    $('record').hidden = true;
    $('stop').hidden = false;
    stopRecording = async () => {
      window.clearTimeout(auto);
      proc.disconnect();
      source.disconnect();
      stream.getTracks().forEach((t) => t.stop());
      await ctx.close();
      const total = chunks.reduce((n, c) => n + c.length, 0);
      const all = new Float32Array(total);
      let off = 0;
      for (const c of chunks) {
        all.set(c, off);
        off += c.length;
      }
      return encodeWav(downsample(all, ctx.sampleRate, TARGET_RATE), Math.min(TARGET_RATE, ctx.sampleRate));
    };
  } catch (err) {
    setStatus(gs, describeError(err), 'error');
  }
}

async function finish() {
  if (!stopRecording) return;
  const stop = stopRecording;
  stopRecording = null;
  const gs = $('greeting-status');
  $('record').hidden = false;
  $('stop').hidden = true;
  const wav = await stop();
  try {
    await api('/api/greeting', { method: 'PUT', body: wav as unknown as BodyInit, headers: { 'Content-Type': 'audio/wav' } });
    setStatus(gs, 'Greeting saved.', 'ok');
  } catch (err) {
    setStatus(gs, describeError(err), 'error');
  }
  void loadGreeting();
}

$('record').onclick = () => void startRecording();
$('stop').onclick = () => void finish();
$('revert').onclick = async () => {
  await api('/api/greeting', { method: 'DELETE' }).catch(() => undefined);
  void loadGreeting();
};
$('hangup').onclick = () => void current?.hangup();
$('mute').onclick = () => {
  const btn = $('mute');
  const muted = btn.getAttribute('aria-pressed') !== 'true';
  current?.setMuted(muted);
  btn.setAttribute('aria-pressed', String(muted));
  btn.textContent = muted ? 'Unmute' : 'Mute';
};

void connectPhone();
void loadVoicemails();
void loadGreeting();
window.setInterval(() => void loadVoicemails(), 60_000);

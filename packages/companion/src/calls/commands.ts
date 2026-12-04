/**
 * Provider-neutral call commands produced by the state machine, and the
 * executor that runs them through a ProviderAdapter's CallControl.
 */

import type { Call, E164, Leg, PhoneLine } from '../domain/types.js';
import type { Logger } from '../log.js';
import type { ProviderAdapter } from '../providers/types.js';
import type { CallPatch, Store } from '../store/types.js';

export type Command =
  | {
      kind: 'dial';
      leg: Leg;
      to: string;
      from: E164;
      timeoutSecs: number;
      amd?: boolean;
      fromDisplayName?: string;
      customHeaders?: Record<string, string>;
    }
  | { kind: 'answer'; legId: string; leg: Leg }
  | { kind: 'hangup'; legId: string }
  | { kind: 'bridge'; legId: string; otherLegId: string }
  | { kind: 'speak'; legId: string; text: string }
  | { kind: 'play'; legId: string; audioUrl: string }
  | { kind: 'gather'; legId: string; prompt: string; validDigits: string; maxDigits: number; timeoutMs: number }
  | { kind: 'record_start'; legId: string; voicemail?: { maxLengthSecs: number } };

const LEG_FIELD: Record<Leg, 'repLegId' | 'prospectLegId' | 'browserLegId'> = {
  rep: 'repLegId',
  prospect: 'prospectLegId',
  browser: 'browserLegId',
};

export interface ExecuteDeps {
  store: Store;
  provider: ProviderAdapter;
  line: PhoneLine;
  log: Logger;
  now: () => Date;
}

/**
 * Run commands in order. A dial stores the new leg id on the call. A failed
 * hang-up is ignored (the leg is usually already gone). Any other failure
 * hangs up the live legs and ends the call as `failed`.
 */
export async function executeCommands(call: Call, commands: Command[], deps: ExecuteDeps): Promise<Call> {
  const { provider, store } = deps;
  let current = call;
  for (const [i, cmd] of commands.entries()) {
    try {
      switch (cmd.kind) {
        case 'dial': {
          const { legId } = await provider.calls.dial({
            from: cmd.from,
            to: cmd.to,
            line: deps.line,
            correlation: { callId: current.id, leg: cmd.leg },
            timeoutSecs: cmd.timeoutSecs,
            answeringMachineDetection: cmd.amd,
            fromDisplayName: cmd.fromDisplayName,
            customHeaders: cmd.customHeaders,
            idempotencyKey: `${current.id}:dial-${cmd.leg}-${i}`,
          });
          current = await store.calls.update(current.id, { [LEG_FIELD[cmd.leg]]: legId } as CallPatch);
          break;
        }
        case 'answer':
          await provider.calls.answer(cmd.legId, { callId: current.id, leg: cmd.leg });
          break;
        case 'hangup':
          await provider.calls.hangup(cmd.legId);
          break;
        case 'bridge':
          await provider.calls.bridge(cmd.legId, cmd.otherLegId);
          break;
        case 'speak':
          await provider.calls.speak(cmd.legId, cmd.text);
          break;
        case 'play':
          await provider.calls.playAudio(cmd.legId, cmd.audioUrl);
          break;
        case 'gather':
          await provider.calls.gather(cmd.legId, {
            prompt: cmd.prompt,
            maxDigits: cmd.maxDigits,
            timeoutMs: cmd.timeoutMs,
            validDigits: cmd.validDigits,
          });
          break;
        case 'record_start':
          await provider.calls.startRecording(
            cmd.legId,
            cmd.voicemail
              ? { channels: 'single', beep: true, maxLengthSecs: cmd.voicemail.maxLengthSecs }
              : { channels: 'dual' },
          );
          break;
      }
    } catch (err) {
      if (cmd.kind === 'hangup') continue;
      const message = err instanceof Error ? err.message : String(err);
      deps.log.error('call command failed', { callId: current.id, command: cmd.kind, error: message.slice(0, 300) });
      for (const legId of [current.repLegId, current.prospectLegId, current.browserLegId]) {
        if (legId) await provider.calls.hangup(legId).catch(() => undefined);
      }
      return store.calls.update(current.id, {
        state: 'ended',
        outcome: current.outcome ?? 'failed',
        endedAt: current.endedAt ?? deps.now().toISOString(),
        error: `${cmd.kind} failed: ${message}`.slice(0, 1000),
      });
    }
  }
  return current;
}

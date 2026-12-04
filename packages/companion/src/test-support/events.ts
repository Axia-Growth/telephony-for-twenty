import type { CallEventKind, LegCorrelation, ProviderCallEvent } from '../providers/types.js';

let seq = 0;

export function callEvent(kind: CallEventKind, overrides: Partial<ProviderCallEvent> & { status?: string } = {}): ProviderCallEvent {
  seq += 1;
  return {
    type: 'call',
    kind,
    eventId: `evt-${seq}`,
    occurredAt: '2026-03-02T15:00:10.000Z',
    legId: 'leg-x',
    correlation: null,
    direction: null,
    from: null,
    to: null,
    connectionRef: null,
    hangupCause: null,
    hangupSource: null,
    machineDetection: null,
    digits: null,
    recordingUrl: null,
    recordingDurationSecs: null,
    ...overrides,
  };
}

export const corr = (callId: string, leg: LegCorrelation['leg']): LegCorrelation => ({ callId, leg });

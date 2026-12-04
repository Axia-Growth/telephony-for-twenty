/** Shared test fixtures. Placeholder numbers only (555-01xx range). */

import type { Call, PhoneLine } from '../domain/types.js';
import type { NewCall } from '../store/types.js';

export const REP_NUMBER = '+15555550100';
export const REP_CELL = '+15555550101';
export const LEAD_NUMBER = '+12125550123';
export const OTHER_REP_NUMBER = '+15555550110';

export function makeLine(overrides: Partial<PhoneLine> = {}): PhoneLine {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    memberId: 'member-1',
    memberEmail: 'rep@example.com',
    displayName: 'Rep One',
    number: REP_NUMBER,
    cellNumber: REP_CELL,
    provider: 'fake',
    providerRefs: { sipUsername: 'rep1' },
    status: 'active',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

export function newCall(overrides: Partial<NewCall> = {}): NewCall {
  return {
    lineId: '00000000-0000-4000-8000-000000000001',
    provider: 'fake',
    direction: 'outbound',
    channel: 'cell_bridge',
    state: 'rep_dialing',
    outcome: null,
    prospectNumber: LEAD_NUMBER,
    repNumber: REP_NUMBER,
    personId: null,
    repLegId: null,
    prospectLegId: null,
    browserLegId: null,
    startedAt: '2026-03-02T15:00:00.000Z',
    answeredAt: null,
    bridgedAt: null,
    endedAt: null,
    talkSeconds: null,
    endCause: null,
    recordingKey: null,
    isVoicemail: false,
    voicemailHeardAt: null,
    transcript: null,
    transcriptStatus: 'none',
    twentyRecordId: null,
    twentySyncedAt: null,
    prospectAnsweredAt: null,
    repMachineDetection: null,
    prospectMachineDetection: null,
    voicemailStartedAt: null,
    browserEndCause: null,
    error: null,
    ...overrides,
  };
}

export function makeCall(overrides: Partial<Call> = {}): Call {
  return {
    ...newCall(),
    id: 'call-1',
    createdAt: '2026-03-02T15:00:00.000Z',
    updatedAt: '2026-03-02T15:00:00.000Z',
    ...overrides,
  } as Call;
}

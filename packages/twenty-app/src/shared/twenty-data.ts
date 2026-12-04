import { appAuth } from 'src/shared/app-auth';
import type { PhoneCallRecord, SmsMessageRecord } from 'src/shared/thread';

// Twenty REST reads for the Phone tab and the Call / Text panels.

type ListBody<K extends string, T> = { data?: Partial<Record<K, T[]>> };

export type PersonSummary = { id: string; name: string; phone: string | null };

type PersonRecord = {
  id: string;
  name?: { firstName?: string | null; lastName?: string | null } | null;
  phones?: { primaryPhoneNumber?: string | null; primaryPhoneCallingCode?: string | null } | null;
};

/** "+1" + "5555550123" -> "+15555550123"; an already-E.164 number is kept. */
export const personPhone = (phones: PersonRecord['phones']): string | null => {
  const number = phones?.primaryPhoneNumber?.replace(/[^\d+]/g, '');
  if (!number) return null;
  if (number.startsWith('+')) return number;
  const code = (phones?.primaryPhoneCallingCode ?? '').replace(/[^\d+]/g, '');
  return code ? `${code.startsWith('+') ? code : `+${code}`}${number}` : number;
};

export const fetchPerson = async (personId: string): Promise<PersonSummary | null> => {
  // The list endpoint with an id filter answers 200 + [] for a record the user
  // can't see, instead of a 404.
  const body = await appAuth.rest.get<ListBody<'people', PersonRecord>>('/rest/people', {
    filter: `id[eq]:${personId}`,
    limit: 1,
    depth: 0,
  });
  const p = body.data?.people?.[0];
  if (!p) return null;
  return {
    id: p.id,
    name: [p.name?.firstName, p.name?.lastName].filter(Boolean).join(' ') || 'Unnamed person',
    phone: personPhone(p.phones),
  };
};

export const fetchCalls = async (personId: string): Promise<PhoneCallRecord[]> =>
  (
    await appAuth.rest.get<ListBody<'phoneCalls', PhoneCallRecord>>('/rest/phoneCalls', {
      filter: `personId[eq]:${personId}`,
      order_by: 'startedAt[DescNullsLast]',
      limit: 100,
      depth: 0,
    })
  ).data?.phoneCalls ?? [];

export const fetchTexts = async (personId: string): Promise<SmsMessageRecord[]> =>
  (
    await appAuth.rest.get<ListBody<'smsMessages', SmsMessageRecord>>('/rest/smsMessages', {
      filter: `personId[eq]:${personId}`,
      order_by: 'sentAt[DescNullsLast]',
      limit: 100,
      depth: 0,
    })
  ).data?.smsMessages ?? [];

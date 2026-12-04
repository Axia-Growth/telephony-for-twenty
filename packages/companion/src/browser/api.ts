/** Fetch helpers for the dialer/standby pages (dialer-session auth). */

export const session = (): string => document.body.dataset.session ?? '';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly nextAllowedAt: string | null,
  ) {
    super(code);
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('X-Dialer-Session', session());
  if (init.body && typeof init.body === 'string') headers.set('Content-Type', 'application/json');
  const res = await fetch(path, { ...init, headers });
  const body = (await res.json().catch(() => ({}))) as { error?: string; nextAllowedAt?: string | null };
  if (!res.ok) throw new ApiError(res.status, body.error ?? `http_${res.status}`, body.nextAllowedAt ?? null);
  return body as T;
}

const MESSAGES: Record<string, string> = {
  invalid_token: 'This session expired. Close the panel and open it again.',
  no_line: 'No phone line is assigned to you yet.',
  invalid_number: "That doesn't look like a valid phone number.",
  self_contact: "You can't call your own line.",
  blocked_do_not_contact: 'This number is on the do-not-contact list.',
  blocked_opted_out: 'This person opted out of contact.',
  blocked_check_failed: "Couldn't verify the do-not-contact list, so the call was blocked. Try again shortly.",
  blocked_calling_hours: "Outside calling hours in the lead's local time.",
  unknown_time_zone: "Couldn't work out the lead's time zone, so the call was blocked.",
  provider_error: 'The phone provider returned an error.',
};

export function describeError(err: unknown): string {
  if (err instanceof ApiError) {
    const base = MESSAGES[err.code] ?? `Something went wrong (${err.code}).`;
    return err.nextAllowedAt ? `${base} Next allowed: ${new Date(err.nextAllowedAt).toLocaleString()}.` : base;
  }
  return err instanceof Error ? err.message : 'Something went wrong.';
}

export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export function setStatus(el: HTMLElement, text: string, kind: 'error' | 'ok' | '' = ''): void {
  el.textContent = text;
  el.className = `status ${kind}`.trim();
}

export const formatTimer = (secs: number) => `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;

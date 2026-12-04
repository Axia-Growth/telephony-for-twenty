/**
 * Inbound SMS compliance keywords (CTIA messaging principles).
 *
 * A message is a keyword only when the WHOLE message is the keyword, ignoring
 * case, whitespace and punctuation: "Stop", " STOP. ", "stop all", "Opt-out".
 * "Please stop texting me" is NOT a keyword message (a person should read it).
 */

export type SmsKeyword = 'STOP' | 'HELP' | 'START';

const STOP_WORDS = new Set(['STOP', 'STOPALL', 'UNSUBSCRIBE', 'CANCEL', 'END', 'QUIT', 'OPTOUT', 'REVOKE']);
const START_WORDS = new Set(['START', 'UNSTOP', 'SUBSCRIBE']);
const HELP_WORDS = new Set(['HELP', 'INFO']);

export function classifyKeyword(text: string | null | undefined): SmsKeyword | null {
  if (!text) return null;
  const word = text
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}]/gu, '')
    .toUpperCase();
  if (!word) return null;
  if (STOP_WORDS.has(word)) return 'STOP';
  if (START_WORDS.has(word)) return 'START';
  if (HELP_WORDS.has(word)) return 'HELP';
  return null;
}

/** The automatic reply for a keyword. */
export function keywordReply(keyword: SmsKeyword, brand: { brandName: string; helpContact: string }): string {
  const name = brand.brandName.trim() || 'Our team';
  switch (keyword) {
    case 'STOP':
      return `You're unsubscribed from ${name} texts and won't receive more messages. Reply START to resubscribe.`;
    case 'START':
      return `You're resubscribed to ${name} texts. Msg & data rates may apply. Reply HELP for help, STOP to unsubscribe.`;
    case 'HELP': {
      const contact = brand.helpContact.trim();
      return `${name}: msg & data rates may apply. Reply STOP to unsubscribe.${contact ? ` Help: ${contact}` : ''}`;
    }
  }
}

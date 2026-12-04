// Product-level constants. The product name leads with "Telephony", never
// with the CRM's name, and the app makes no claim of endorsement.
export const APP_DISPLAY_NAME = 'Telephony for Twenty';
export const APP_DESCRIPTION =
  'Call and text leads from Person records: browser calling, a Phone tab with calls and texts, an Inbox, voicemail, recordings and transcripts. Runs against your own self-hosted companion and telephony provider.';
export const APP_AUTHOR = 'Telephony for Twenty contributors';
export const APP_CATEGORY = 'Communication';
export const REPO_URL = 'https://github.com/Axia-Growth/telephony-for-twenty';
export const ISSUES_URL = `${REPO_URL}/issues`;

/** The single, non-secret application variable: where the companion lives. */
export const COMPANION_BASE_URL_VARIABLE_NAME = 'COMPANION_BASE_URL';
export const DEFAULT_COMPANION_BASE_URL = 'https://companion.example.com';

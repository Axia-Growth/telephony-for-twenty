import { defineApplication } from 'twenty-sdk/define';

import {
  APP_AUTHOR,
  APP_CATEGORY,
  APP_DESCRIPTION,
  APP_DISPLAY_NAME,
  COMPANION_BASE_URL_VARIABLE_NAME,
  DEFAULT_COMPANION_BASE_URL,
  ISSUES_URL,
  REPO_URL,
} from 'src/constants/app';
import {
  APPLICATION_UID,
  COMPANION_BASE_URL_VARIABLE_UID,
} from 'src/constants/universal-identifiers';

type ApplicationConfig = Parameters<typeof defineApplication>[0];

/** Same shape as the SDK's IframeMediaPermission (added in twenty-sdk 2.56). */
type IframeMediaPermission = { origin: string; microphone: boolean; camera: boolean };

/**
 * Origin of your companion, baked in at BUILD time because Twenty grants
 * iframe media permissions per origin from the manifest:
 *   COMPANION_ORIGIN=https://phone.example.com npx twenty dev:build
 * The runtime base URL is the COMPANION_BASE_URL application variable.
 */
const buildEnv = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
export const COMPANION_ORIGIN = (() => {
  const raw = buildEnv.COMPANION_ORIGIN?.trim() || DEFAULT_COMPANION_BASE_URL;
  try {
    return new URL(raw).origin;
  } catch {
    return DEFAULT_COMPANION_BASE_URL;
  }
})();

// Built as a widened variable (not an object literal passed inline) so the
// fields newer than the twenty-sdk 2.43 typings type-check on 2.43 and still
// reach the manifest: the build spreads unknown application keys through.
// The marketplace "about" text is read from this package's README.md.
export const applicationConfig: ApplicationConfig & {
  requestedIframeMediaPermissions: IframeMediaPermission[];
  category: string;
  websiteUrl: string;
  issueReportUrl: string;
} = {
  universalIdentifier: APPLICATION_UID,
  displayName: APP_DISPLAY_NAME,
  description: APP_DESCRIPTION,
  author: APP_AUTHOR,
  category: APP_CATEGORY,
  logo: 'public/logo.svg',
  websiteUrl: REPO_URL,
  issueReportUrl: ISSUES_URL,
  applicationVariables: {
    [COMPANION_BASE_URL_VARIABLE_NAME]: {
      universalIdentifier: COMPANION_BASE_URL_VARIABLE_UID,
      label: 'Companion base URL',
      description:
        'Public https URL of your self-hosted companion, e.g. https://phone.example.com (not a secret: it is sent to the browser).',
      value: DEFAULT_COMPANION_BASE_URL,
      isSecret: false,
    },
  },
  // Browser calling runs in an iframe of the companion (front components have
  // no RTCPeerConnection), so the companion origin needs the microphone.
  requestedIframeMediaPermissions: [{ origin: COMPANION_ORIGIN, microphone: true, camera: false }],
};

export default defineApplication(applicationConfig);

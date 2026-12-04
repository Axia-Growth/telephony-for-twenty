import { defineApplicationRole, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { APP_DISPLAY_NAME } from 'src/constants/app';
import {
  CONVERSATION_OBJECT_UID,
  DEFAULT_ROLE_UID,
  PHONE_CALL_OBJECT_UID,
  ROLE_CONVERSATION_PERMISSION_UID,
  ROLE_PERSON_PERMISSION_UID,
  ROLE_PHONE_CALL_PERMISSION_UID,
  ROLE_SMS_MESSAGE_PERMISSION_UID,
  ROLE_WORKSPACE_MEMBER_PERMISSION_UID,
  SMS_MESSAGE_OBJECT_UID,
} from 'src/constants/universal-identifiers';

// Front components run with (user's role ∩ this role). They only READ: every
// write (calls, texts, conversations) is made by the companion with its own
// API key, so this role grants no update or delete anywhere.
const readOnly = (universalIdentifier: string, objectUniversalIdentifier: string) => ({
  universalIdentifier,
  objectUniversalIdentifier,
  canReadObjectRecords: true,
  canUpdateObjectRecords: false,
  canSoftDeleteObjectRecords: false,
  canDestroyObjectRecords: false,
});

export default defineApplicationRole({
  universalIdentifier: DEFAULT_ROLE_UID,
  label: `${APP_DISPLAY_NAME} role`,
  description: `${APP_DISPLAY_NAME}: read-only on calls, texts, conversations, people and workspace members`,
  canReadAllObjectRecords: false,
  canUpdateAllObjectRecords: false,
  canSoftDeleteAllObjectRecords: false,
  canDestroyAllObjectRecords: false,
  objectPermissions: [
    readOnly(ROLE_PHONE_CALL_PERMISSION_UID, PHONE_CALL_OBJECT_UID),
    readOnly(ROLE_SMS_MESSAGE_PERMISSION_UID, SMS_MESSAGE_OBJECT_UID),
    readOnly(ROLE_CONVERSATION_PERMISSION_UID, CONVERSATION_OBJECT_UID),
    readOnly(ROLE_PERSON_PERMISSION_UID, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.person.universalIdentifier),
    readOnly(
      ROLE_WORKSPACE_MEMBER_PERMISSION_UID,
      STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.workspaceMember.universalIdentifier,
    ),
  ],
});

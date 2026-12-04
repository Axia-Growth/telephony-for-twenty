import { defineObject, FieldType } from 'twenty-sdk/define';

import {
  CONVERSATION_EXTERNAL_KEY_FIELD_UID,
  CONVERSATION_LAST_ACTIVITY_AT_FIELD_UID,
  CONVERSATION_LAST_CHANNEL_FIELD_UID,
  CONVERSATION_LAST_CHANNEL_IDS,
  CONVERSATION_LAST_PREVIEW_FIELD_UID,
  CONVERSATION_NAME_FIELD_UID,
  CONVERSATION_OBJECT_UID,
  CONVERSATION_PROSPECT_NUMBER_FIELD_UID,
  CONVERSATION_REP_NUMBER_FIELD_UID,
  CONVERSATION_UNREAD_FIELD_UID,
} from 'src/constants/universal-identifiers';
import { selectOptions } from 'src/shared/select-options';

// One row per (rep line, lead): the latest call or text and its read state.
// Powers the Inbox views. Written only by the companion (upsert key:
// externalConversationKey = "<repNumber>:<prospectNumber>").
export default defineObject({
  universalIdentifier: CONVERSATION_OBJECT_UID,
  nameSingular: 'conversation',
  namePlural: 'conversations',
  labelSingular: 'Conversation',
  labelPlural: 'Conversations',
  description: 'Latest call or text between a lead and a rep line',
  icon: 'IconInbox',
  isUICreatable: false,
  labelIdentifierFieldMetadataUniversalIdentifier: CONVERSATION_NAME_FIELD_UID,
  fields: [
    { universalIdentifier: CONVERSATION_NAME_FIELD_UID, type: FieldType.TEXT, name: 'name', label: 'Contact', icon: 'IconUser' },
    { universalIdentifier: CONVERSATION_PROSPECT_NUMBER_FIELD_UID, type: FieldType.TEXT, name: 'prospectNumber', label: 'Lead number', icon: 'IconPhone' },
    { universalIdentifier: CONVERSATION_REP_NUMBER_FIELD_UID, type: FieldType.TEXT, name: 'repNumber', label: 'Rep number', icon: 'IconPhone' },
    { universalIdentifier: CONVERSATION_LAST_ACTIVITY_AT_FIELD_UID, type: FieldType.DATE_TIME, name: 'lastActivityAt', label: 'Last activity', icon: 'IconClock' },
    {
      universalIdentifier: CONVERSATION_LAST_CHANNEL_FIELD_UID,
      type: FieldType.SELECT,
      name: 'lastChannel',
      label: 'Channel',
      icon: 'IconArrowsSplit',
      defaultValue: "'SMS'",
      options: selectOptions(CONVERSATION_LAST_CHANNEL_IDS, [
        ['CALL', 'Call', 'green'],
        ['SMS', 'Text', 'blue'],
      ]),
    },
    { universalIdentifier: CONVERSATION_LAST_PREVIEW_FIELD_UID, type: FieldType.TEXT, name: 'lastPreview', label: 'Latest', icon: 'IconMessage' },
    {
      universalIdentifier: CONVERSATION_UNREAD_FIELD_UID,
      type: FieldType.BOOLEAN,
      name: 'unread',
      label: 'Unread',
      icon: 'IconMail',
      defaultValue: false,
    },
    {
      universalIdentifier: CONVERSATION_EXTERNAL_KEY_FIELD_UID,
      type: FieldType.TEXT,
      name: 'externalConversationKey',
      label: 'Conversation key',
      icon: 'IconKey',
      isUnique: true,
      isUIEditable: false,
    },
  ],
});

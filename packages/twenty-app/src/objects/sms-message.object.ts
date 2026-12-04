import { defineObject, FieldType } from 'twenty-sdk/define';

import {
  SMS_BODY_FIELD_UID,
  SMS_DIRECTION_FIELD_UID,
  SMS_DIRECTION_IDS,
  SMS_EXTERNAL_ID_FIELD_UID,
  SMS_KEYWORD_FIELD_UID,
  SMS_KEYWORD_IDS,
  SMS_MESSAGE_OBJECT_UID,
  SMS_NAME_FIELD_UID,
  SMS_PROSPECT_NUMBER_FIELD_UID,
  SMS_PROVIDER_FIELD_UID,
  SMS_REP_NUMBER_FIELD_UID,
  SMS_SENT_AT_FIELD_UID,
  SMS_STATUS_FIELD_UID,
  SMS_STATUS_IDS,
} from 'src/constants/universal-identifiers';
import { selectOptions } from 'src/shared/select-options';

// One row per text sent or received on a rep's line. Written only by the
// companion (upsert key: externalMessageId).
export default defineObject({
  universalIdentifier: SMS_MESSAGE_OBJECT_UID,
  nameSingular: 'smsMessage',
  namePlural: 'smsMessages',
  labelSingular: 'Text',
  labelPlural: 'Texts',
  description: 'A text message sent or received on a rep line',
  icon: 'IconMessage',
  isUICreatable: false,
  labelIdentifierFieldMetadataUniversalIdentifier: SMS_NAME_FIELD_UID,
  fields: [
    { universalIdentifier: SMS_NAME_FIELD_UID, type: FieldType.TEXT, name: 'name', label: 'Preview', icon: 'IconAbc' },
    {
      universalIdentifier: SMS_PROVIDER_FIELD_UID,
      type: FieldType.TEXT,
      name: 'provider',
      label: 'Provider',
      description: 'Telephony adapter that handled the text',
      icon: 'IconPlug',
      isUIEditable: false,
    },
    {
      universalIdentifier: SMS_DIRECTION_FIELD_UID,
      type: FieldType.SELECT,
      name: 'direction',
      label: 'Direction',
      icon: 'IconArrowsExchange',
      defaultValue: "'OUTBOUND'",
      options: selectOptions(SMS_DIRECTION_IDS, [
        ['INBOUND', 'Inbound', 'blue'],
        ['OUTBOUND', 'Outbound', 'green'],
      ]),
    },
    {
      universalIdentifier: SMS_STATUS_FIELD_UID,
      type: FieldType.SELECT,
      name: 'status',
      label: 'Status',
      icon: 'IconCircleCheck',
      defaultValue: "'QUEUED'",
      options: selectOptions(SMS_STATUS_IDS, [
        ['QUEUED', 'Queued', 'gray'],
        ['SENT', 'Sent', 'sky'],
        ['DELIVERED', 'Delivered', 'green'],
        ['FAILED', 'Failed', 'red'],
        ['RECEIVED', 'Received', 'blue'],
        ['BLOCKED', 'Blocked', 'orange'],
      ]),
    },
    { universalIdentifier: SMS_BODY_FIELD_UID, type: FieldType.TEXT, name: 'body', label: 'Message', icon: 'IconMessage' },
    { universalIdentifier: SMS_REP_NUMBER_FIELD_UID, type: FieldType.TEXT, name: 'repNumber', label: 'Rep number', icon: 'IconPhone' },
    { universalIdentifier: SMS_PROSPECT_NUMBER_FIELD_UID, type: FieldType.TEXT, name: 'prospectNumber', label: 'Lead number', icon: 'IconPhone' },
    { universalIdentifier: SMS_SENT_AT_FIELD_UID, type: FieldType.DATE_TIME, name: 'sentAt', label: 'Sent at', icon: 'IconClock' },
    {
      universalIdentifier: SMS_KEYWORD_FIELD_UID,
      type: FieldType.SELECT,
      name: 'keyword',
      label: 'Keyword',
      description: 'Compliance keyword in an inbound text',
      icon: 'IconShieldCheck',
      options: selectOptions(SMS_KEYWORD_IDS, [
        ['STOP', 'Stop', 'red'],
        ['HELP', 'Help', 'yellow'],
        ['START', 'Start', 'green'],
      ]),
    },
    {
      universalIdentifier: SMS_EXTERNAL_ID_FIELD_UID,
      type: FieldType.TEXT,
      name: 'externalMessageId',
      label: 'Companion message id',
      icon: 'IconId',
      isUnique: true,
      isUIEditable: false,
    },
  ],
});

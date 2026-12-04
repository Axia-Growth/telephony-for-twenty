import {
  defineField,
  FieldType,
  RelationType,
  STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS,
} from 'twenty-sdk/define';

import { SMS_PERSON_FIELD_UID, PERSON_SMS_MESSAGES_FIELD_UID, SMS_MESSAGE_OBJECT_UID } from 'src/constants/universal-identifiers';

// Inverse of smsMessage.person.
export default defineField({
  universalIdentifier: PERSON_SMS_MESSAGES_FIELD_UID,
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.person.universalIdentifier,
  type: FieldType.RELATION,
  name: 'smsMessages',
  label: 'Texts',
  icon: 'IconMessage',
  relationTargetObjectMetadataUniversalIdentifier: SMS_MESSAGE_OBJECT_UID,
  relationTargetFieldMetadataUniversalIdentifier: SMS_PERSON_FIELD_UID,
  universalSettings: {
    relationType: RelationType.ONE_TO_MANY,
  },
});

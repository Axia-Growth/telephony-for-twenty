import {
  defineField,
  FieldType,
  OnDeleteAction,
  RelationType,
  STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS,
} from 'twenty-sdk/define';

import { SMS_PERSON_FIELD_UID, PERSON_SMS_MESSAGES_FIELD_UID, SMS_MESSAGE_OBJECT_UID } from 'src/constants/universal-identifiers';

// Texts: The lead. Null until a Person with this number exists.
export default defineField({
  universalIdentifier: SMS_PERSON_FIELD_UID,
  objectUniversalIdentifier: SMS_MESSAGE_OBJECT_UID,
  type: FieldType.RELATION,
  name: 'person',
  label: 'Person',
  icon: 'IconUser',
  relationTargetObjectMetadataUniversalIdentifier:
    STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.person.universalIdentifier,
  relationTargetFieldMetadataUniversalIdentifier: PERSON_SMS_MESSAGES_FIELD_UID,
  universalSettings: {
    relationType: RelationType.MANY_TO_ONE,
    onDelete: OnDeleteAction.SET_NULL,
    joinColumnName: 'personId',
  },
});

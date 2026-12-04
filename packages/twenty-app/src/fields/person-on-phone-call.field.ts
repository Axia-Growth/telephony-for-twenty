import {
  defineField,
  FieldType,
  OnDeleteAction,
  RelationType,
  STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS,
} from 'twenty-sdk/define';

import { CALL_PERSON_FIELD_UID, PERSON_PHONE_CALLS_FIELD_UID, PHONE_CALL_OBJECT_UID } from 'src/constants/universal-identifiers';

// Calls: The lead. Null until a Person with this number exists.
export default defineField({
  universalIdentifier: CALL_PERSON_FIELD_UID,
  objectUniversalIdentifier: PHONE_CALL_OBJECT_UID,
  type: FieldType.RELATION,
  name: 'person',
  label: 'Person',
  icon: 'IconUser',
  relationTargetObjectMetadataUniversalIdentifier:
    STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.person.universalIdentifier,
  relationTargetFieldMetadataUniversalIdentifier: PERSON_PHONE_CALLS_FIELD_UID,
  universalSettings: {
    relationType: RelationType.MANY_TO_ONE,
    onDelete: OnDeleteAction.SET_NULL,
    joinColumnName: 'personId',
  },
});

import {
  defineField,
  FieldType,
  RelationType,
  STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS,
} from 'twenty-sdk/define';

import { CALL_PERSON_FIELD_UID, PERSON_PHONE_CALLS_FIELD_UID, PHONE_CALL_OBJECT_UID } from 'src/constants/universal-identifiers';

// Inverse of phoneCall.person.
export default defineField({
  universalIdentifier: PERSON_PHONE_CALLS_FIELD_UID,
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.person.universalIdentifier,
  type: FieldType.RELATION,
  name: 'phoneCalls',
  label: 'Calls',
  icon: 'IconPhone',
  relationTargetObjectMetadataUniversalIdentifier: PHONE_CALL_OBJECT_UID,
  relationTargetFieldMetadataUniversalIdentifier: CALL_PERSON_FIELD_UID,
  universalSettings: {
    relationType: RelationType.ONE_TO_MANY,
  },
});

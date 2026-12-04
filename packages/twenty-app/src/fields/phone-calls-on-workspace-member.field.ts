import {
  defineField,
  FieldType,
  RelationType,
  STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS,
} from 'twenty-sdk/define';

import { CALL_REP_FIELD_UID, MEMBER_PHONE_CALLS_FIELD_UID, PHONE_CALL_OBJECT_UID } from 'src/constants/universal-identifiers';

// Inverse of phoneCall.rep.
export default defineField({
  universalIdentifier: MEMBER_PHONE_CALLS_FIELD_UID,
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.workspaceMember.universalIdentifier,
  type: FieldType.RELATION,
  name: 'phoneCalls',
  label: 'Calls',
  icon: 'IconPhone',
  relationTargetObjectMetadataUniversalIdentifier: PHONE_CALL_OBJECT_UID,
  relationTargetFieldMetadataUniversalIdentifier: CALL_REP_FIELD_UID,
  universalSettings: {
    relationType: RelationType.ONE_TO_MANY,
  },
});

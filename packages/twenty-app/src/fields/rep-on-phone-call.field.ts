import {
  defineField,
  FieldType,
  OnDeleteAction,
  RelationType,
  STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS,
} from 'twenty-sdk/define';

import { CALL_REP_FIELD_UID, MEMBER_PHONE_CALLS_FIELD_UID, PHONE_CALL_OBJECT_UID } from 'src/constants/universal-identifiers';

// Calls: The workspace member whose line handled it.
export default defineField({
  universalIdentifier: CALL_REP_FIELD_UID,
  objectUniversalIdentifier: PHONE_CALL_OBJECT_UID,
  type: FieldType.RELATION,
  name: 'rep',
  label: 'Rep',
  icon: 'IconUserCircle',
  relationTargetObjectMetadataUniversalIdentifier:
    STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.workspaceMember.universalIdentifier,
  relationTargetFieldMetadataUniversalIdentifier: MEMBER_PHONE_CALLS_FIELD_UID,
  universalSettings: {
    relationType: RelationType.MANY_TO_ONE,
    onDelete: OnDeleteAction.SET_NULL,
    joinColumnName: 'repId',
  },
});

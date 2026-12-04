import {
  defineField,
  FieldType,
  OnDeleteAction,
  RelationType,
  STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS,
} from 'twenty-sdk/define';

import { SMS_REP_FIELD_UID, MEMBER_SMS_MESSAGES_FIELD_UID, SMS_MESSAGE_OBJECT_UID } from 'src/constants/universal-identifiers';

// Texts: The workspace member whose line handled it.
export default defineField({
  universalIdentifier: SMS_REP_FIELD_UID,
  objectUniversalIdentifier: SMS_MESSAGE_OBJECT_UID,
  type: FieldType.RELATION,
  name: 'rep',
  label: 'Rep',
  icon: 'IconUserCircle',
  relationTargetObjectMetadataUniversalIdentifier:
    STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.workspaceMember.universalIdentifier,
  relationTargetFieldMetadataUniversalIdentifier: MEMBER_SMS_MESSAGES_FIELD_UID,
  universalSettings: {
    relationType: RelationType.MANY_TO_ONE,
    onDelete: OnDeleteAction.SET_NULL,
    joinColumnName: 'repId',
  },
});

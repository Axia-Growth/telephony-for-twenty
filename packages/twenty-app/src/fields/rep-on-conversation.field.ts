import {
  defineField,
  FieldType,
  OnDeleteAction,
  RelationType,
  STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS,
} from 'twenty-sdk/define';

import { CONVERSATION_REP_FIELD_UID, MEMBER_CONVERSATIONS_FIELD_UID, CONVERSATION_OBJECT_UID } from 'src/constants/universal-identifiers';

// Conversations: The workspace member whose line handled it.
export default defineField({
  universalIdentifier: CONVERSATION_REP_FIELD_UID,
  objectUniversalIdentifier: CONVERSATION_OBJECT_UID,
  type: FieldType.RELATION,
  name: 'rep',
  label: 'Rep',
  icon: 'IconUserCircle',
  relationTargetObjectMetadataUniversalIdentifier:
    STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.workspaceMember.universalIdentifier,
  relationTargetFieldMetadataUniversalIdentifier: MEMBER_CONVERSATIONS_FIELD_UID,
  universalSettings: {
    relationType: RelationType.MANY_TO_ONE,
    onDelete: OnDeleteAction.SET_NULL,
    joinColumnName: 'repId',
  },
});

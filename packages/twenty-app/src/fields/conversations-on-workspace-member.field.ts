import {
  defineField,
  FieldType,
  RelationType,
  STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS,
} from 'twenty-sdk/define';

import { CONVERSATION_REP_FIELD_UID, MEMBER_CONVERSATIONS_FIELD_UID, CONVERSATION_OBJECT_UID } from 'src/constants/universal-identifiers';

// Inverse of conversation.rep.
export default defineField({
  universalIdentifier: MEMBER_CONVERSATIONS_FIELD_UID,
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.workspaceMember.universalIdentifier,
  type: FieldType.RELATION,
  name: 'conversations',
  label: 'Conversations',
  icon: 'IconInbox',
  relationTargetObjectMetadataUniversalIdentifier: CONVERSATION_OBJECT_UID,
  relationTargetFieldMetadataUniversalIdentifier: CONVERSATION_REP_FIELD_UID,
  universalSettings: {
    relationType: RelationType.ONE_TO_MANY,
  },
});

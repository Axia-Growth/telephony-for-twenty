import {
  defineField,
  FieldType,
  RelationType,
  STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS,
} from 'twenty-sdk/define';

import { CONVERSATION_PERSON_FIELD_UID, PERSON_CONVERSATIONS_FIELD_UID, CONVERSATION_OBJECT_UID } from 'src/constants/universal-identifiers';

// Inverse of conversation.person.
export default defineField({
  universalIdentifier: PERSON_CONVERSATIONS_FIELD_UID,
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.person.universalIdentifier,
  type: FieldType.RELATION,
  name: 'conversations',
  label: 'Conversations',
  icon: 'IconInbox',
  relationTargetObjectMetadataUniversalIdentifier: CONVERSATION_OBJECT_UID,
  relationTargetFieldMetadataUniversalIdentifier: CONVERSATION_PERSON_FIELD_UID,
  universalSettings: {
    relationType: RelationType.ONE_TO_MANY,
  },
});

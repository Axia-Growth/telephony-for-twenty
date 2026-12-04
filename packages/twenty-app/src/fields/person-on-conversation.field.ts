import {
  defineField,
  FieldType,
  OnDeleteAction,
  RelationType,
  STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS,
} from 'twenty-sdk/define';

import { CONVERSATION_PERSON_FIELD_UID, PERSON_CONVERSATIONS_FIELD_UID, CONVERSATION_OBJECT_UID } from 'src/constants/universal-identifiers';

// Conversations: The lead. Null until a Person with this number exists.
export default defineField({
  universalIdentifier: CONVERSATION_PERSON_FIELD_UID,
  objectUniversalIdentifier: CONVERSATION_OBJECT_UID,
  type: FieldType.RELATION,
  name: 'person',
  label: 'Person',
  icon: 'IconUser',
  relationTargetObjectMetadataUniversalIdentifier:
    STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.person.universalIdentifier,
  relationTargetFieldMetadataUniversalIdentifier: PERSON_CONVERSATIONS_FIELD_UID,
  universalSettings: {
    relationType: RelationType.MANY_TO_ONE,
    onDelete: OnDeleteAction.SET_NULL,
    joinColumnName: 'personId',
  },
});

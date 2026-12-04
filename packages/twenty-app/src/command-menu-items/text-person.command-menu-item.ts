import {
  defineCommandMenuItem,
  isSelectAll,
  STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS,
} from 'twenty-sdk/define';

import { TEXT_COMMAND_MENU_ITEM_UID, TEXT_FRONT_COMPONENT_UID } from 'src/constants/universal-identifiers';

// Pinned "Text" button on Person records; opens the text panel for the selected person.
export default defineCommandMenuItem({
  universalIdentifier: TEXT_COMMAND_MENU_ITEM_UID,
  label: 'Text',
  shortLabel: 'Text',
  icon: 'IconMessage',
  isPinned: true,
  availabilityType: 'RECORD_SELECTION',
  availabilityObjectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.person.universalIdentifier,
  frontComponentUniversalIdentifier: TEXT_FRONT_COMPONENT_UID,
  conditionalAvailabilityExpression: !isSelectAll,
});

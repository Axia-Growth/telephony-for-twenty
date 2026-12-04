import {
  defineCommandMenuItem,
  isSelectAll,
  STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS,
} from 'twenty-sdk/define';

import { CALL_COMMAND_MENU_ITEM_UID, CALL_FRONT_COMPONENT_UID } from 'src/constants/universal-identifiers';

// Pinned "Call" button on Person records; opens the call panel for the selected person.
export default defineCommandMenuItem({
  universalIdentifier: CALL_COMMAND_MENU_ITEM_UID,
  label: 'Call',
  shortLabel: 'Call',
  icon: 'IconPhone',
  isPinned: true,
  availabilityType: 'RECORD_SELECTION',
  availabilityObjectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.person.universalIdentifier,
  frontComponentUniversalIdentifier: CALL_FRONT_COMPONENT_UID,
  conditionalAvailabilityExpression: !isSelectAll,
});

import { defineNavigationMenuItem, NavigationMenuItemType } from 'twenty-sdk/define';

import { ALL_CONVERSATIONS_NAV_ITEM_UID, ALL_CONVERSATIONS_VIEW_UID } from 'src/constants/universal-identifiers';

// Left-nav shortcut to the "All conversations" view.
export default defineNavigationMenuItem({
  universalIdentifier: ALL_CONVERSATIONS_NAV_ITEM_UID,
  type: NavigationMenuItemType.VIEW,
  viewUniversalIdentifier: ALL_CONVERSATIONS_VIEW_UID,
  icon: 'IconMessages',
  position: 3,
});

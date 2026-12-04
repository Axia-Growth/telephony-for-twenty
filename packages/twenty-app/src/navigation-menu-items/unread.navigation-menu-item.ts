import { defineNavigationMenuItem, NavigationMenuItemType } from 'twenty-sdk/define';

import { UNREAD_NAV_ITEM_UID, UNREAD_VIEW_UID } from 'src/constants/universal-identifiers';

// Left-nav shortcut to the "Unread" view.
export default defineNavigationMenuItem({
  universalIdentifier: UNREAD_NAV_ITEM_UID,
  type: NavigationMenuItemType.VIEW,
  viewUniversalIdentifier: UNREAD_VIEW_UID,
  icon: 'IconMail',
  position: 2,
});

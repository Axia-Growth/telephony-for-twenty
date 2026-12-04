import { defineNavigationMenuItem, NavigationMenuItemType } from 'twenty-sdk/define';

import { MY_INBOX_NAV_ITEM_UID, MY_INBOX_VIEW_UID } from 'src/constants/universal-identifiers';

// Left-nav shortcut to the "My inbox" view.
export default defineNavigationMenuItem({
  universalIdentifier: MY_INBOX_NAV_ITEM_UID,
  type: NavigationMenuItemType.VIEW,
  viewUniversalIdentifier: MY_INBOX_VIEW_UID,
  icon: 'IconInbox',
  position: 1,
});

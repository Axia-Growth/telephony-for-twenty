import {
  definePageLayoutTab,
  PageLayoutTabLayoutMode,
  STANDARD_PAGE_LAYOUT_UNIVERSAL_IDENTIFIERS,
} from 'twenty-sdk/define';

import {
  PHONE_TAB_UID,
  PHONE_THREAD_FRONT_COMPONENT_UID,
  PHONE_WIDGET_UID,
} from 'src/constants/universal-identifiers';

// "Phone" tab on every Person record: one thread of calls and texts, with a
// text composer and a Call button.
export default definePageLayoutTab({
  universalIdentifier: PHONE_TAB_UID,
  pageLayoutUniversalIdentifier:
    STANDARD_PAGE_LAYOUT_UNIVERSAL_IDENTIFIERS.personRecordPage.universalIdentifier,
  title: 'Phone',
  position: 6,
  icon: 'IconPhone',
  layoutMode: PageLayoutTabLayoutMode.VERTICAL_LIST,
  widgets: [
    {
      universalIdentifier: PHONE_WIDGET_UID,
      title: 'Calls and texts',
      type: 'FRONT_COMPONENT',
      heightBehavior: 'TAB_VIEWPORT',
      configuration: {
        configurationType: 'FRONT_COMPONENT',
        frontComponentUniversalIdentifier: PHONE_THREAD_FRONT_COMPONENT_UID,
      },
    },
  ],
});

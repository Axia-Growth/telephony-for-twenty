import { defineView, ViewOpenRecordIn, ViewType } from 'twenty-sdk/define';

import { CONVERSATION_OBJECT_UID, ALL_CONVERSATIONS_VIEW_UID } from 'src/constants/universal-identifiers';
import { inboxViewFields, newestFirst, viewIds } from 'src/views/inbox-view-parts';

// Every conversation in the workspace (what each user sees is still limited by their role).
const ids = viewIds(2);

export default defineView({
  universalIdentifier: ALL_CONVERSATIONS_VIEW_UID,
  name: 'All conversations',
  icon: 'IconMessages',
  objectUniversalIdentifier: CONVERSATION_OBJECT_UID,
  type: ViewType.TABLE,
  position: 2,
  openRecordIn: ViewOpenRecordIn.RECORD_PAGE,
  fields: inboxViewFields(ids, { withRep: true }),
  filters: [],
  sorts: [newestFirst(ids[11])],
});

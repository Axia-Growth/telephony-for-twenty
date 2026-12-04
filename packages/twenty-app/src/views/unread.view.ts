import { defineView, ViewOpenRecordIn, ViewType } from 'twenty-sdk/define';

import { CONVERSATION_OBJECT_UID, UNREAD_VIEW_UID } from 'src/constants/universal-identifiers';
import { inboxViewFields, newestFirst, repIsMeFilter, unreadFilter, viewIds } from 'src/views/inbox-view-parts';

// Conversations on my line with activity I have not opened yet.
const ids = viewIds(1);

export default defineView({
  universalIdentifier: UNREAD_VIEW_UID,
  name: 'Unread',
  icon: 'IconMail',
  objectUniversalIdentifier: CONVERSATION_OBJECT_UID,
  type: ViewType.TABLE,
  position: 1,
  openRecordIn: ViewOpenRecordIn.RECORD_PAGE,
  fields: inboxViewFields(ids, { withRep: false }),
  filters: [repIsMeFilter(ids[9]), unreadFilter(ids[10])],
  sorts: [newestFirst(ids[11])],
});

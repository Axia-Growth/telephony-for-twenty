import { defineView, ViewOpenRecordIn, ViewType } from 'twenty-sdk/define';

import { CONVERSATION_OBJECT_UID, MY_INBOX_VIEW_UID } from 'src/constants/universal-identifiers';
import { inboxViewFields, newestFirst, repIsMeFilter, viewIds } from 'src/views/inbox-view-parts';

// Every conversation on my line, most recent activity first.
const ids = viewIds(0);

export default defineView({
  universalIdentifier: MY_INBOX_VIEW_UID,
  name: 'My inbox',
  icon: 'IconInbox',
  objectUniversalIdentifier: CONVERSATION_OBJECT_UID,
  type: ViewType.TABLE,
  position: 0,
  openRecordIn: ViewOpenRecordIn.RECORD_PAGE,
  fields: inboxViewFields(ids, { withRep: false }),
  filters: [repIsMeFilter(ids[9])],
  sorts: [newestFirst(ids[11])],
});

import { ViewFilterOperand, ViewSortDirection } from 'twenty-sdk/define';

import {
  CONVERSATION_LAST_ACTIVITY_AT_FIELD_UID,
  CONVERSATION_LAST_CHANNEL_FIELD_UID,
  CONVERSATION_LAST_PREVIEW_FIELD_UID,
  CONVERSATION_NAME_FIELD_UID,
  CONVERSATION_PERSON_FIELD_UID,
  CONVERSATION_REP_FIELD_UID,
  CONVERSATION_UNREAD_FIELD_UID,
  INBOX_VIEW_PARTS_IDS,
} from 'src/constants/universal-identifiers';

// Shared columns / filters / sorts for the Inbox views. Each view takes its
// own 12-id slice of INBOX_VIEW_PARTS_IDS so every view field, filter and sort
// keeps a stable universal identifier across upgrades.
export const VIEW_SLICE_SIZE = 12;
export const viewIds = (viewIndex: number): readonly string[] =>
  INBOX_VIEW_PARTS_IDS.slice(viewIndex * VIEW_SLICE_SIZE, (viewIndex + 1) * VIEW_SLICE_SIZE);

export const inboxViewFields = (ids: readonly string[], opts: { withRep: boolean }) => {
  const columns: Array<{ field: string; size: number }> = [
    { field: CONVERSATION_NAME_FIELD_UID, size: 180 },
    { field: CONVERSATION_LAST_CHANNEL_FIELD_UID, size: 100 },
    { field: CONVERSATION_LAST_PREVIEW_FIELD_UID, size: 340 },
    { field: CONVERSATION_LAST_ACTIVITY_AT_FIELD_UID, size: 160 },
    { field: CONVERSATION_UNREAD_FIELD_UID, size: 90 },
    { field: CONVERSATION_PERSON_FIELD_UID, size: 180 },
    ...(opts.withRep ? [{ field: CONVERSATION_REP_FIELD_UID, size: 150 }] : []),
  ];
  return columns.map((c, position) => ({
    universalIdentifier: ids[position],
    fieldMetadataUniversalIdentifier: c.field,
    position,
    size: c.size,
    isVisible: true,
  }));
};

/** rep = the signed-in workspace member (same value shape as "Assigned to me"). */
export const repIsMeFilter = (id: string) => ({
  universalIdentifier: id,
  fieldMetadataUniversalIdentifier: CONVERSATION_REP_FIELD_UID,
  operand: ViewFilterOperand.IS,
  value: JSON.stringify({ isCurrentWorkspaceMemberSelected: true, selectedRecordIds: [] }),
});

export const unreadFilter = (id: string) => ({
  universalIdentifier: id,
  fieldMetadataUniversalIdentifier: CONVERSATION_UNREAD_FIELD_UID,
  operand: ViewFilterOperand.IS,
  value: 'true',
});

export const newestFirst = (id: string) => ({
  universalIdentifier: id,
  fieldMetadataUniversalIdentifier: CONVERSATION_LAST_ACTIVITY_AT_FIELD_UID,
  direction: ViewSortDirection.DESC,
});

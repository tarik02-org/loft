import type { Thread } from "@loft/domain/Thread";

import { draftIn, withWritten } from "#/message/drafts.ts";
import type { MessageDraft } from "#/message/drafts.ts";
import { changeMessage } from "#/message/messageDraft.ts";
import { withViews } from "#/views/ownedViews.ts";

/** Puts a message that the server has refused into the field of its thread again, before what was written since. */
export const writeBack = ({ id, projectId }: Pick<Thread, "id" | "projectId">, written: MessageDraft): void => {
  withViews(projectId, (store) => {
    changeMessage({ store, name: draftIn(id) }, (since) => withWritten(written, since));
  });
};

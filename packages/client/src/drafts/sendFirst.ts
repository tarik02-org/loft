import type { SendMessage, Thread } from "@loft/domain/Thread";
import { onFailed } from "@loft/utils/ending";

import { writeBack } from "#/drafts/writeBack.ts";
import type { MessageDraft } from "#/message/drafts.ts";
import { sentHere, sentOf } from "#/message/sent.ts";
import { whileUnsent } from "#/message/unsent.ts";
import { sendToThread } from "#/queries/threads.ts";

interface First {
  readonly text: string;
  /** The same as its field has it, for when the server refuses it. */
  readonly written: MessageDraft;
  /** The last position that the thread has. */
  readonly after: number;
}

/** Sends a text to a thread that was made for it a moment ago. It is there from the start for who goes there. */
export const sendFirst = (thread: Pick<Thread, "id" | "projectId">, { text, written, after }: First) => {
  const message: SendMessage = { text, attachmentIds: [] };
  const place = { newId: crypto.randomUUID(), after, isSteer: false };
  const sent = sentOf(message, written, place);
  return sendToThread(thread.id, { message, newId: place.newId }).pipe(
    sentHere.whileSending(thread.id, sent),
    onFailed(() => {
      writeBack(thread, written);
    }),
    whileUnsent({ threadId: thread.id, message, written, at: sent.at, ...place }),
  );
};

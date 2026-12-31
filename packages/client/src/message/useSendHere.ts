import type { SendMessage, ThreadId } from "@loft/domain/Thread";

import { asOne } from "#/connection/asOne.ts";
import type { MessageDraft } from "#/message/drafts.ts";
import { sentHere, sentOf } from "#/message/sent.ts";
import type { Sent } from "#/message/sent.ts";
import { whileUnsent } from "#/message/unsent.ts";
import { useSend } from "#/queries/threads.ts";

interface SendHere {
  /** What the field had, for when the server refuses it. */
  readonly draft: MessageDraft;
  /** The last position that the thread has. */
  readonly after: number;
  /** Whether its agent is at work. */
  readonly isSteer: boolean;
  /** Called with what is in the conversation from now on. */
  readonly onLeave?: (sent: Sent) => void;
}

/** Sends messages to a thread. Each is in the conversation at once, and goes also after the app was closed. */
export function useSendHere(threadId: ThreadId) {
  const { run, error, reset } = useSend(threadId);
  return {
    error,
    reset,
    send: (message: SendMessage, { draft, after, isSteer, onLeave }: SendHere) =>
      asOne(`thread ${threadId}`, message, (newId) => {
        const place = { newId, after, isSteer };
        const sent = sentOf(message, draft, place);
        onLeave?.(sent);
        return run({ message, newId }).pipe(
          sentHere.whileSending(threadId, sent),
          whileUnsent({ threadId, message, written: draft, at: sent.at, ...place }),
        );
      }),
  };
}

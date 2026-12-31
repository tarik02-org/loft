import type { WordsPlace } from "@loft/domain/Request";
import type { ThreadId } from "@loft/domain/Thread";

import { wantedInThread } from "#/thread/wanted.ts";

/** Leads to what the person had said, in whichever thread that was. */
export function goToWords({ threadId, position, callId }: WordsPlace, openThread: (id: ThreadId) => void): void {
  wantedInThread.want(threadId, {
    place: callId === undefined ? { _tag: "Text", position } : { _tag: "Call", position, callId },
    words: [],
  });
  openThread(threadId);
}

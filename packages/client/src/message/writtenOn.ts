import type { ThreadId } from "@loft/domain/Thread";
import { createStore, useStore } from "zustand";

import { withWritten } from "#/message/drafts.ts";
import type { MessageDraft } from "#/message/drafts.ts";
import { changeMessage, messageNow, NOTHING } from "#/message/messageDraft.ts";
import type { DraftPlace } from "#/message/messageDraft.ts";
import type { Sent } from "#/message/sent.ts";

// Who starts a thread may write on at once, in the field that the first message has left. The thread has a field of its
// own, which goes on with that.

interface WrittenOn {
  /** The first message. */
  readonly sent: Sent;
  readonly written: MessageDraft;
  /** Whether they were in the field. */
  readonly hasFocus: boolean;
  /** Whether they come from a page without the head and the side of a thread. */
  readonly isFromPage: boolean;
}

const store = createStore<ReadonlyMap<ThreadId, WrittenOn>>(() => new Map());

const without = (threadId: ThreadId) => [...store.getState()].filter(([id]) => id !== threadId);

export const writtenOn = {
  /** Takes what was written since out of the field of the page. */
  leave: (threadId: ThreadId, from: DraftPlace, about: Omit<WrittenOn, "written">): void => {
    const written = messageNow(from);
    changeMessage(from, () => NOTHING);
    store.setState(new Map([...without(threadId), [threadId, { ...about, written }]]), true);
  },
  /** Puts it into the field of the thread, before what may be there by now. */
  arrive: (threadId: ThreadId, to: DraftPlace): void => {
    const { written } = store.getState().get(threadId) ?? {};
    if (written !== undefined) {
      store.setState(new Map(without(threadId)), true);
      changeMessage(to, (since) => withWritten(written, since));
    }
  },
};

export const useWrittenOn = (threadId: ThreadId): WrittenOn | undefined => useStore(store, (all) => all.get(threadId));

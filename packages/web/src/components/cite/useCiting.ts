import { orTell } from "@loft/plugin/client/tell";
import { useStart } from "@loft/plugin/client/start";
import * as Effect from "effect/Effect";
import type * as Thread from "@loft/domain/Thread";
import { isPhoneNow } from "@loft/ui/useIsPhone";
import { isAnswer, selectedTexts } from "@loft/ui/findRanges";
import type { RefObject } from "react";

import { cite as citeParts } from "@loft/client/conversation/citing";
import type { CitedPart } from "@loft/client/conversation/citing";
import { composers } from "@loft/client/message/composers";
import { sourceOf } from "@loft/client/thread/find";
import type { OpenThread } from "@loft/client/thread/openThread";

/** Cites what a conversation has, in the message field that was used last. */
export function useCiting(threadId: Thread.ThreadId, open: OpenThread, root: RefObject<HTMLElement | null>) {
  // The compiler passes over a hook that calls none, and all rows of a conversation are drawn again for new functions.
  "use memo";
  const start = useStart();
  const selected = (range?: Range): ReadonlyArray<CitedPart> =>
    (root.current === null ? [] : selectedTexts(root.current, range)).map(({ row, element, words, nth }) => ({
      source: sourceOf(open.view.getState().turns, row, isAnswer(element)),
      selected: { words, nth },
      text: Effect.succeed(words),
    }));

  const cite = (parts: ReadonlyArray<CitedPart>) => {
    // Only the tap can bring up the keyboard. The comment comes after the server finds the citation.
    if (isPhoneNow()) {
      composers.current()?.focusForCitation();
    }

    start(citeParts(threadId, parts).pipe(orTell("Couldn't cite the selection")));
  };

  return { selected, cite };
}

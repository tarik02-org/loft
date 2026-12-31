import type { LeaveAnswer } from "@loft/domain/Request";
import type { ThreadId } from "@loft/domain/Thread";
import { useState } from "react";

import { useThreads } from "#/queries/lists.ts";
import { useSaidByHand } from "#/queries/requests.ts";
import { begunIn, holdingOf, isTakenBack } from "#/requests/longer.ts";

/** What was said for more than that once, as far as it holds. */
export function useLasting(
  { answer, threadId }: { readonly answer: LeaveAnswer; readonly threadId: ThreadId },
  now: number,
) {
  const { longer } = answer;
  const { data, isFetching } = useSaidByHand(longer !== undefined);
  const threads = useThreads();
  const [wasRevoked, setWasRevoked] = useState(false);
  const word = answer._tag === "Declined" ? "never" : "allow";
  const at = { word, threadId: begunIn(threads, threadId), now } as const;
  const isKnown = longer !== undefined && data !== undefined;
  // What was said just now may not be among them until they are read again.
  const isRevoked = isKnown && !isFetching ? isTakenBack(data, longer, at) : wasRevoked;
  if (isRevoked !== wasRevoked) {
    setWasRevoked(isRevoked);
  }
  return { isRevoked, holding: isKnown ? holdingOf(data, longer, at) : [] };
}

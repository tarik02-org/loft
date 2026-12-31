import type { PluginAction } from "@loft/domain/Access";
import { showHidden } from "@loft/domain/hiddenText";
import { byUrgency, isAwaited } from "@loft/domain/Request";
import type { Request, RequestId } from "@loft/domain/Request";
import type { Thread } from "@loft/domain/Thread";

import type { Notice } from "#/notices/notice.ts";
import type { Sight } from "#/requests/inSight.ts";
import { aboutAsk, asked } from "#/requests/requests.ts";

/** What waits for the person, while they read elsewhere and see none of it. */
interface Unseen {
  readonly first: Request;
  /** The subagent that asks, if one does. */
  readonly by: string | undefined;
  readonly count: number;
}

interface Waiting {
  readonly requests: ReadonlyArray<Request>;
  /** Whether one can be answered without scrolling. */
  readonly sightOf: (id: RequestId) => Sight;
  readonly subagents: ReadonlyArray<Pick<Thread, "id" | "title">>;
}

/** What waits for an answer: the one in sight that comes first, or, where none is in sight, what to say of them. */
export function waitingIn({ requests, sightOf, subagents }: Waiting): {
  readonly first: Request | undefined;
  readonly seen: Request | undefined;
  readonly unseen: Unseen | undefined;
} {
  const waiting = byUrgency(requests.filter(({ answer }) => answer === null));
  const [first] = waiting;
  const seen = waiting.find(({ id }) => sightOf(id) === "in");
  return {
    first,
    seen,
    // One in sight says enough, and one that comes is there soon.
    unseen:
      first === undefined || seen !== undefined || !waiting.some(({ id }) => sightOf(id) === "out")
        ? undefined
        : { first, by: subagents.find(({ id }) => id === first.threadId)?.title, count: waiting.length },
  };
}

/**
 * Leads to the card of what waits. Nothing is answered here: one line does not say all that the person would agree to.
 */
export function askedNotice(
  { first, by, count }: Unseen,
  { actions, goTo }: { readonly actions: ReadonlyArray<PluginAction>; readonly goTo: () => void },
): Notice {
  const about = aboutAsk(first.ask);
  const note = [...(by === undefined ? [] : [`Subagent ${by}`]), ...(count === 1 ? [] : [`1 of ${count}`])];
  return {
    kind: "asked",
    id: "asked",
    tone: isAwaited(first) ? "warning" : "plain",
    title: showHidden(asked(first.ask, actions)),
    detail: about === undefined ? undefined : showHidden(about),
    leads: { note: note.length === 0 ? undefined : note.join(" · "), run: goTo },
  };
}

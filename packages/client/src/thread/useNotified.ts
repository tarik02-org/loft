import { isAwaited } from "@loft/domain/Request";
import type { Request } from "@loft/domain/Request";
import type * as Thread from "@loft/domain/Thread";
import { UNSAID } from "@loft/plugin/client/change";
import { useEffect, useRef } from "react";

import { useTellInSight, useTellSeen } from "#/queries/notifications.ts";
import { hasActedWithin, onActing } from "#/waking/acting.ts";

/** How long ago somebody may have done something in the app to be taken for there. The docs say it too. */
const THERE_FOR = 2 * 60_000;

/** Another one with each thing that a person may be notified of; nothing while there is none. */
const newsOf = ({ state, updatedAt }: Thread.Thread, requests: ReadonlyArray<Request>): string | undefined => {
  const asked = requests.filter((request) => request.answer === null && isAwaited(request)).map(({ id }) => id);
  return asked.length > 0 ? asked.join(" ") : state === "running" ? undefined : `${state} ${updatedAt}`;
};

/** Where a thread is drawn. Both stay the same for as long as that does. */
export interface Sight {
  /** Whether it is drawn at all, and not only kept for when somebody goes back to it. It always is without this. */
  readonly isShown?: boolean;
  /** Whether it can be seen now. */
  readonly isThere: () => boolean;
  /** Calls it each time that this has changed, until what it answers is called. */
  readonly onChange: (heed: () => void) => () => void;
}

/**
 * Says what need not be told outside of the app, and what need not be there any more: `docs/internals/services.md`. An
 * app that is only open does not count. While somebody is there, what comes waits for them to do something.
 */
export function useNotified(
  thread: Thread.Thread,
  requests: ReadonlyArray<Request>,
  { isShown = true, isThere: isInSight, onChange }: Sight,
) {
  const { id } = thread;
  const { mutate: tellSeen } = useTellSeen();
  const { mutate: tellInSight } = useTellInSight();
  const news = newsOf(thread, requests);
  /** What it was last about, so that the same is not taken for new where this only begins again. */
  const latest = useRef<{ readonly id: Thread.ThreadId; readonly news: string | undefined; readonly isSeen: boolean }>(
    undefined,
  );
  useEffect(() => {
    if (!isShown) {
      return undefined;
    }
    const before = latest.current;
    const isSame = before?.id === id && before.news === news;
    if (!isSame) {
      latest.current = { id, news, isSeen: false };
    }
    if (news === undefined) {
      return undefined;
    }
    const isThere = () => isInSight() && hasActedWithin(THERE_FOR);
    const look = () => {
      if (latest.current?.isSeen === false && isThere()) {
        latest.current = { id, news, isSeen: true };
        // It is told again as something is new, and what it is about is seen in the app anyway.
        tellSeen(id, { failed: UNSAID });
      }
    };
    if (before?.id !== id) {
      look();
    } else if (!isSame && isThere()) {
      tellInSight(id, { failed: UNSAID });
    }
    const stop = onActing(look);
    const leave = onChange(look);
    return () => {
      stop();
      leave();
    };
  }, [id, news, isShown, isInSight, onChange, tellSeen, tellInSight]);
}

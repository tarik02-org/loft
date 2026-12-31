import type { EngineEvent } from "@loft/engine/Engine";

/** Messages that the engine of a session has, and its agent has not read. */
export const makeUnreadMessages = () => {
  const waiting = new Set<string>();
  const taken = new Set<string>();
  /** Those that are no person's word, such as an event or what another agent says, with when each came. */
  const news = new Map<string, number>();
  return {
    hasSome: () => waiting.size > 0,
    /** Answers whether the agent is still to read it. */
    add: (messageId: string): boolean => {
      if (taken.has(messageId)) {
        return false;
      }
      waiting.add(messageId);
      return true;
    },
    /** The same of one that the agent reads after its calls, unless they take long. */
    addNews: (messageId: string, at: number): void => {
      if (!taken.has(messageId) && !news.has(messageId)) {
        news.set(messageId, at);
      }
    },
    /** Since when such a one waits. */
    newsSince: (): number | undefined => (news.size === 0 ? undefined : Math.min(...news.values())),
    follow: (event: EngineEvent): void => {
      if (event._tag === "Taken") {
        taken.add(event.messageId);
        waiting.delete(event.messageId);
        news.delete(event.messageId);
      } else if (event._tag === "Ended") {
        // What was not taken by then is given up, or is taken next.
        waiting.clear();
        news.clear();
      }
    },
  };
};
export type UnreadMessages = ReturnType<typeof makeUnreadMessages>;

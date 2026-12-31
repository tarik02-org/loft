import type { ThreadId } from "@loft/domain/Thread";
import { Person } from "@loft/plugin/server/Person";
import type { Standing } from "@loft/plugin/server/Standing";
import { Threads } from "@loft/plugin/server/Threads";
import { Work } from "@loft/plugin/server/Work";
import * as Effect from "effect/Effect";

import { settingsOf } from "../contract/Chat.ts";
import { ChatStore } from "./ChatStore.ts";
import { missedBy, refusalOf } from "./notes.ts";
import type { Note } from "./notes.ts";
import { sentFrom } from "./sentAs.ts";
import type { ReplyId } from "./store/replies.ts";
import type { Tie } from "./store/ties.ts";
import type { TurnNow } from "./telling.ts";

/** What the plugin tells an agent of its replies has this at the beginning of its key. */
const NOTES = "note:";

/** Tells the agent of a thread something about its replies. */
export const makeNoting = Effect.fn("makeNoting")(function* (threadId: ThreadId) {
  const store = yield* ChatStore;
  const threads = yield* Threads;
  const work = yield* Work;
  const person = yield* Person;

  /** For whom the agent works now, by its last turn. */
  const standingNow = Effect.map(work.reachOf({ threadId }), ({ standing }) => standing);
  /** For whom the agent worked in a turn. A note about it is for no more than that. */
  const standingOf = Effect.fnUntraced(function* ({ isPersonsAlone, lastSentAs }: TurnNow) {
    if (isPersonsAlone) {
      return null;
    }
    const from = lastSentAs === null ? undefined : sentFrom(lastSentAs);
    const asker = from === undefined ? undefined : yield* store.messages.askerOf(from.message);
    if (asker === undefined) {
      return yield* standingNow;
    }
    const { projectId } = yield* threads.get(threadId);
    const { who, levels, connectionId } = asker;
    return yield* work.standingFor({ who, levels, limitsAt: settingsOf(connectionId), projectId });
  });
  const send = Effect.fnUntraced(function* (standing: Standing, key: string, told: Note, tie: Tie | undefined) {
    const place = tie === undefined ? {} : { place: { key: tie.id, name: tie.called } };
    yield* work.send(threadId, `${NOTES}${key}`, { standing, ...place, ...told });
    return true;
  });

  return {
    /** Answers whether it will hear it. */
    note: Effect.fnUntraced(
      function* (turn: TurnNow, key: string, told: Note, tie: Tie | undefined) {
        return yield* send(yield* standingOf(turn), key, told, tie);
      },
      // Such as when no model is there for it. It is no reason to tell nothing else.
      Effect.catchTags({ NotFound: () => Effect.succeed(false), Rejected: () => Effect.succeed(false) }),
    ),
    /**
     * Of a reply that waited, and that its place will not get. If the agent was told of one a moment ago, or cannot be
     * told, the person is.
     */
    missed: Effect.fnUntraced(
      function* (id: ReplyId, tie: Tie, how: Parameters<typeof missedBy>[1]) {
        if ((yield* threads.get(threadId)).closedAt !== null) {
          return;
        }
        const told = refusalOf([{ why: missedBy(tie.name, how), called: tie.called }]);
        const isTold =
          (yield* store.talks.get(threadId))?.turn?.isCorrecting !== true &&
          (yield* send(yield* standingNow, `missed:${id}`, told, tie).pipe(
            Effect.catchTag("Rejected", () => Effect.succeed(false)),
          ));
        yield* isTold ? Effect.void : person.hears(threadId);
      },
      Effect.catchTag("NotFound", () => Effect.void),
    ),
    /** Whether one is still on its way to the agent. */
    isOnItsWay: Effect.map(work.waiting(threadId, NOTES), (count) => count > 0),
  };
});

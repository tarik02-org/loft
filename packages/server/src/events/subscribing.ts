import { ask } from "@loft/database/Store";
import { NotFound, Rejected } from "@loft/domain/error";
import type { McpServer } from "@loft/domain/McpServer";
import { LOFT } from "@loft/domain/Subscription";
import type { NewSubscription, SubscriptionId } from "@loft/domain/Subscription";
import type * as Thread from "@loft/domain/Thread";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";

import { joined } from "../history/Mark.ts";
import type { Mark } from "../history/Mark.ts";
import { MarkStore } from "../history/MarkStore.ts";
import { Threads } from "../threads/Threads.ts";
import { OWN } from "./ownEvents.ts";
import type { OwnSubjects } from "./ownEvents.ts";
import type { SubscriptionNews } from "./subscriptionNews.ts";
import type { Subscriptions } from "./Subscriptions.ts";
import { SubscriptionStore } from "./SubscriptionStore.ts";

/** How long somebody who subscribes waits for the server. */
const ANSWER = Duration.seconds(20);
const invalid = (detail: string) => new Rejected({ reason: "Invalid", detail });

interface Options {
  readonly news: SubscriptionNews;
  readonly subjects: Pick<OwnSubjects, "subject">;
  /** The servers that a thread may use. */
  readonly usableFor: (
    thread: Pick<Thread.Thread, "id" | "projectId">,
  ) => Effect.Effect<ReadonlyArray<Pick<McpServer, "name">>>;
}

/** Subscribes threads, and waits until the server has said something to that. */
export const makeSubscribing = Effect.fn("makeSubscribing")(function* ({ news, subjects, usableFor }: Options) {
  const { announce, changed } = news;
  const store = yield* SubscriptionStore;
  const marks = yield* MarkStore;
  const threads = yield* Threads;

  /** Refuses what could never tell the thread anything, or does already. */
  const check = Effect.fnUntraced(function* (
    { id: threadId, projectId, parent }: Pick<Thread.Thread, "id" | "projectId" | "parent">,
    wanted: NewSubscription,
    ceiling: Mark | null,
  ) {
    if (parent !== null) {
      return yield* invalid("A subagent is done with its answer, so nothing wakes it. Subscribe its parent instead");
    }
    if (wanted.server === LOFT) {
      if (!OWN.events.some(({ name }) => name === wanted.event)) {
        const names = OWN.events.map(({ name }) => name).join(", ");
        return yield* invalid(`${LOFT} has no event "${wanted.event}". There are: ${names}`);
      }
      const about = yield* subjects.subject({ projectId, ceiling }, wanted.arguments).pipe(Effect.mapError(invalid));
      if ("threadId" in about && about.threadId === threadId) {
        return yield* invalid("A thread does not hear of itself");
      }
    } else if (!(yield* usableFor({ id: threadId, projectId })).some(({ name }) => name === wanted.server)) {
      return yield* invalid(`This thread cannot use an MCP server "${wanted.server}"`);
    }
    if (wanted.until.at !== null && wanted.until.at <= (yield* Clock.currentTimeMillis)) {
      return yield* invalid("The time it should end at has passed");
    }
    const same = yield* ask(store.like(threadId, wanted));
    if (same !== undefined) {
      return yield* invalid(`This thread is subscribed to this already, as ${same}`);
    }
  });

  /** Until the server took it or refused it, or cannot be asked. */
  const outcome = Effect.fnUntraced(function* (id: SubscriptionId) {
    const notes = yield* news.notes;
    for (;;) {
      if ((yield* ask(store.isSettled(id))) !== false) {
        return;
      }
      yield* PubSub.take(notes);
    }
  }, Effect.scoped);

  const subscribe: Subscriptions["Service"]["subscribe"] = Effect.fn("Subscriptions.subscribe")(
    function* (threadId, wanted, callId, newId, through) {
      const thread = yield* threads.meta(threadId);
      const add = Effect.gen(function* () {
        const ceiling = joined([
          callId === undefined ? null : yield* ask(marks.of({ threadId, callId })),
          through === undefined ? null : [through],
        ]);
        yield* check(thread, wanted, ceiling);
        const id = yield* ask(store.add(threadId, wanted, { callId: callId ?? null, ceiling, newId }));
        yield* changed;
        return id;
      });
      const before = callId === undefined ? undefined : yield* ask(store.madeBy(threadId, callId));
      const id = before ?? (yield* add);
      yield* Effect.timeoutOption(outcome(id), ANSWER);
      const made = yield* ask(store.shown(id));
      if (made === undefined) {
        return yield* new NotFound({ entity: "Subscription", id });
      }
      if (made.state._tag === "Ended" && made.state.reason === "refused" && made.events === 0) {
        // It never was one.
        yield* Effect.andThen(ask(store.remove(id)), announce);
        return yield* invalid(made.state.detail ?? "The server refused it");
      }
      return made;
    },
  );
  return subscribe;
});

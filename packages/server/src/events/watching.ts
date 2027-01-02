import { passingOver } from "@loft/database/statements";
import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import type { McpServerName } from "@loft/domain/McpServer";
import type { SubscriptionId } from "@loft/domain/Subscription";
import type { McpEvent } from "@loft/mcp/McpEvents";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { flow } from "effect/Function";
import * as Option from "effect/Option";

import { joined } from "../history/Mark.ts";
import type { Mark } from "../history/Mark.ts";
import { McpServers } from "../mcp/McpServers.ts";
import { PutAway } from "../threads/PutAway.ts";
import { isOfLoft } from "./ownEvents.ts";
import type { OwnSubjects } from "./ownEvents.ts";
import type { SubscriptionChanges } from "./subscriptionChanges.ts";
import type { SubscriptionNews } from "./subscriptionNews.ts";
import { SubscriptionStore } from "./SubscriptionStore.ts";
import type { Kept } from "./SubscriptionStore.ts";

/** After its time, a subscription waits so long for a server that is down to say what happened before. */
const PATIENCE = Duration.minutes(10);

/** So long after a thread is back, a server may still tell all at once that happened while nobody listened. */
const CATCHING_UP = Duration.toMillis("1 minute");

interface Options {
  readonly subscriptions: SubscriptionChanges;
  readonly news: SubscriptionNews;
  readonly subjects: Pick<OwnSubjects, "isOver">;
}

/** Sees to it that a thread hears only of what it still may, and that what is over ends. */
export const makeWatching = Effect.fn("makeWatching")(function* ({ subscriptions, news, subjects }: Options) {
  const { announce, changed } = news;
  const store = yield* SubscriptionStore;
  const servers = yield* McpServers;
  const putAway = yield* PutAway;
  const inTransaction = flow(yield* makeAtomically(), orDieAway);

  const refuseIfOver = Effect.fnUntraced(function* (subscription: Kept) {
    // Deleting the subscriber's project can hide the subject too. Check again with the subscriber's project locked.
    if (!(yield* store.lockProject(subscription)) || !(yield* subjects.isOver(subscription))) {
      return false;
    }
    const reason = "What it was about was deleted, or is in a zone now that this thread cannot reach.";
    yield* subscriptions.ended(subscription, { reason: "refused", detail: reason, told: reason });
    return true;
  }, inTransaction);

  const reachableFor = ({ projectId, threadId }: Pick<Kept, "projectId" | "threadId">) =>
    // What a project that is gone uses.
    Effect.catchTag(servers.reachable(projectId, threadId), "NotFound", () => Effect.succeed([]));

  /** Whether its thread may use the server now. If it may not any more, it is over. */
  const isAllowed = Effect.fnUntraced(function* (subscription: Kept) {
    if (isOfLoft(subscription)) {
      if (!(yield* subjects.isOver(subscription))) {
        return true;
      }
      if (yield* refuseIfOver(subscription)) {
        yield* announce;
      }
      return false;
    }
    const isServer = ({ name }: { readonly name: McpServerName }) => name === subscription.server;
    if ((yield* reachableFor(subscription)).some(isServer)) {
      return true;
    }
    if (yield* servers.isOff(subscription.server)) {
      // It goes on waiting for when the server is turned on again.
      return false;
    }
    yield* subscriptions.cutOff(subscription, (yield* servers.list).some(isServer) ? "serverOff" : "serverRemoved");
    yield* changed;
    return false;
  });

  /** Those that rested at the last look, and since when the others are back that did. */
  const resting = new Set<SubscriptionId>();
  const backSince = new Map<SubscriptionId, number>();
  const noteResting = (id: SubscriptionId, isPutAway: boolean, now: number) => {
    if (isPutAway) {
      resting.add(id);
      backSince.delete(id);
    } else if (resting.delete(id)) {
      backSince.set(id, now);
    } else if (now - (backSince.get(id) ?? now) > CATCHING_UP) {
      backSince.delete(id);
    }
  };

  /** `said` is whose word from outside stands behind the event itself. */
  const take = Effect.fnUntraced(function* ({ id }: Pick<Kept, "id">, event: McpEvent, said: Mark | null = null) {
    // Who listens may have it from before it was changed.
    const subscription = yield* ask(store.get(id));
    if (subscription === undefined) {
      return;
    }
    const { at } = subscription.until;
    // What a server that was down has kept may be from after the end. A time nobody can read does not count.
    const isLate = at !== null && Option.exists(DateTime.make(event.at), (time) => DateTime.toEpochMillis(time) > at);
    if (!isLate && (yield* isAllowed(subscription))) {
      const whose = { ...subscription, ceiling: joined([subscription.ceiling, said]) };
      const isLimited =
        resting.has(id) || backSince.has(id) || (yield* putAway.among([subscription.threadId])).size > 0;
      yield* (yield* subscriptions.take(whose, event, isLimited)) ? changed : announce;
    }
  });

  const startedAt = yield* Clock.currentTimeMillis;
  const sweepOne = Effect.fnUntraced(function* (subscription: Kept, now: number, isPutAway: boolean) {
    const { at } = subscription.until;
    if ((yield* isAllowed(subscription)) && at !== null && isOfLoft(subscription) && now > at) {
      yield* subscriptions.ended(subscription, { reason: "time", detail: null, told: null });
      yield* announce;
    } else if (!isOfLoft(subscription) && isPutAway && at !== null && now > at) {
      yield* subscriptions.ended(subscription, {
        reason: "time",
        detail: null,
        told: "Its time ran out while this thread or its project was settled, and nobody listened since then, so events may have been missed.",
      });
      yield* changed;
    } else if (!isOfLoft(subscription) && at !== null && now > Math.max(at, startedAt) + Duration.toMillis(PATIENCE)) {
      // While it is connected, listening ends it in time.
      yield* subscriptions.ended(subscription, {
        reason: "time",
        detail: null,
        told: "Its time is over, and its server could not be reached before that, so events may have been missed.",
      });
      yield* changed;
    }
  });
  /** Ends those that are over for a reason no server tells of. */
  const sweep = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const all = yield* ask(store.kept({ state: "active" }));
    const away = yield* putAway.among([...new Set(all.map(({ threadId }) => threadId))]);
    for (const subscription of all) {
      const isPutAway = away.has(subscription.threadId);
      noteResting(subscription.id, isPutAway, now);
      yield* sweepOne(subscription, now, isPutAway).pipe(
        passingOver("A subscription was not looked after", { subscriptionId: subscription.id }),
      );
    }
  });
  return { take, sweep };
});

import { ask } from "@loft/database/Store";
import { NotFound, Rejected } from "@loft/domain/error";
import { LOFT } from "@loft/domain/Subscription";
import type { EventSource, SubscriptionId } from "@loft/domain/Subscription";
import type * as Thread from "@loft/domain/Thread";
import type { CallId } from "@loft/domain/CallId";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";

import { Changes } from "../changes/Changes.ts";
import { keepLooking } from "@loft/utils/keepLooking";
import { McpServers } from "../mcp/McpServers.ts";
import { joined } from "../history/Mark.ts";
import { MarkStore } from "../history/MarkStore.ts";
import { MarkStoreLive } from "../history/MarkStoreLive.ts";
import { ThreadStoreLive } from "../history/ThreadStoreLive.ts";
import { PutAway } from "../threads/PutAway.ts";
import { HappeningStoreLive } from "../threads/HappeningStoreLive.ts";
import { Threads } from "../threads/Threads.ts";
import { makeListening } from "./listening.ts";
import { makeOwnEvents, makeOwnSubjects, OWN } from "./ownEvents.ts";
import { makeSubscribing } from "./subscribing.ts";
import { makeSubscriptionChanges } from "./subscriptionChanges.ts";
import { makeSubscriptionNews } from "./subscriptionNews.ts";
import { Subscriptions } from "./Subscriptions.ts";
import { SubscriptionStore } from "./SubscriptionStore.ts";
import type { SubscriptionChange } from "./SubscriptionStore.ts";
import { SubscriptionStoreLive } from "./SubscriptionStoreLive.ts";
import { makeWatching } from "./watching.ts";

/** How soon it is seen that a server was removed or turned off. */
const LOOK_AGAIN = Duration.seconds(10);
/** What a project that is gone uses. */
const none = () => Effect.succeed([]);
const invalid = (detail: string) => new Rejected({ reason: { _tag: "Invalid" }, detail });

export const makeSubscriptions = Effect.fn("makeSubscriptions")(function* () {
  const store = yield* SubscriptionStore;
  const marks = yield* MarkStore;
  const { topics } = yield* Changes;
  const servers = yield* McpServers;
  const threads = yield* Threads;
  const subscriptions = yield* makeSubscriptionChanges();
  const subjects = yield* makeOwnSubjects();
  const news = yield* makeSubscriptionNews();
  const { change, changed: haveChanged } = news;
  const { take, sweep } = yield* makeWatching({ subscriptions, news, subjects });

  const usableFor = ({ id, projectId }: Pick<Thread.Thread, "id" | "projectId">) =>
    Effect.catchTag(servers.usable(projectId, id), "NotFound", none);
  const own = yield* makeOwnEvents({ take, subject: subjects.subject });
  const listening = yield* makeListening({ subscriptions, news, take });

  const look = Effect.andThen(sweep, listening.begin);
  const changes = yield* news.changes;
  yield* keepLooking({
    round: Effect.as(look, LOOK_AGAIN),
    news: PubSub.take(changes),
    broken: "Subscriptions were not looked after",
    afterBroken: LOOK_AGAIN,
  }).pipe(Effect.forkScoped);

  yield* topics.pipe(
    Stream.filter((told) => told.includes("turnedOff")),
    Stream.runForEach(() => change),
    Effect.forkScoped,
  );

  yield* (yield* PutAway).changes.pipe(
    Stream.runForEach(() => change),
    Effect.forkScoped,
  );

  // At first too, as somebody may have been asked while no server ran.
  yield* topics.pipe(
    Stream.filter((told) => told.includes("requests")),
    Stream.runForEach(() =>
      Effect.catchDefect(own.asks, (defect) => Effect.logError("Threads were not told what others ask", { defect })),
    ),
    Effect.forkScoped,
  );

  const one = Effect.fnUntraced(function* (id: SubscriptionId) {
    return (yield* ask(store.get(id))) ?? (yield* new NotFound({ entity: "Subscription", id }));
  });

  const list = ask(store.recent);

  const sources: Subscriptions["Service"]["sources"] = Effect.fn("Subscriptions.sources")(function* (id) {
    const ofServers = yield* Effect.forEach(
      yield* usableFor(yield* threads.meta(id)),
      ({ name: server }): Effect.Effect<EventSource> =>
        servers.connect(server).pipe(
          Effect.flatMap((connection) => connection.events.types),
          Effect.scoped,
          Effect.match({
            onSuccess: (types) => ({
              server,
              events: types.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
              problem: null,
            }),
            onFailure: ({ _tag, message }) => ({
              server,
              events: [],
              problem: _tag === "McpUnsupported" ? null : message,
            }),
          }),
        ),
      { concurrency: 8 },
    );
    return [OWN, ...ofServers];
  });

  const named: Subscriptions["Service"]["named"] = Effect.fn("Subscriptions.named")(function* (id, name) {
    const server = (yield* usableFor(yield* threads.meta(id))).find((usable) => usable.name === name)?.name;
    return server ?? (name.toLowerCase() === LOFT.toLowerCase() ? LOFT : undefined);
  });

  const ended = own.ended;

  const subscribe = yield* makeSubscribing({ news, subjects, usableFor });

  const changeInSubscriptions = Effect.fn("Subscriptions.change")(function* (
    id: SubscriptionId,
    changed: SubscriptionChange,
    callId: CallId,
  ) {
    const { threadId, ceiling, server, callId: madeBy } = yield* one(id);
    if (changed.at !== undefined && changed.at <= (yield* Clock.currentTimeMillis)) {
      return yield* invalid("The time it should end at has passed");
    }
    const both = joined([ceiling, yield* ask(marks.of({ threadId, callId }))]);
    if (!(yield* ask(store.change(id, { ...changed, ceiling: both })))) {
      return yield* invalid(
        server === LOFT && madeBy === null ? "It is over, or only the person may extend it." : "It is over",
      );
    }
    yield* haveChanged;
    return (yield* ask(store.shown(id))) ?? (yield* new NotFound({ entity: "Subscription", id }));
  });

  const end = Effect.fn("Subscriptions.end")(function* (id: SubscriptionId, by: "agent" | "person") {
    const dropped = yield* subscriptions.endedBy(yield* one(id), by);
    yield* haveChanged;
    return dropped;
  });

  const markOf = Effect.fn("Subscriptions.markOf")((id: SubscriptionId) =>
    Effect.map(ask(store.get(id)), (found) => found?.ceiling ?? null),
  );

  const endAll: Subscriptions["Service"]["endAll"] = Effect.fn("Subscriptions.endAll")(function* (projectId) {
    for (const subscription of yield* ask(store.kept({ projectId }))) {
      yield* subscriptions.endedBy(subscription, "person");
    }
    yield* change;
  });

  const receive = listening.receive;

  return Subscriptions.of({
    list,
    sources,
    named,
    ended,
    subscribe,
    change: changeInSubscriptions,
    end,
    markOf,
    endAll,
    receive,
  });
});

export const SubscriptionsLive = Layer.effect(Subscriptions, makeSubscriptions()).pipe(
  Layer.provide(Layer.mergeAll(SubscriptionStoreLive, HappeningStoreLive, MarkStoreLive, ThreadStoreLive)),
);

import { ask } from "@loft/database/Store";
import type { McpServerName } from "@loft/domain/McpServer";
import { LOFT } from "@loft/domain/Subscription";
import type { McpEvent } from "@loft/mcp/McpEvents";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FiberMap from "effect/FiberMap";
import * as PubSub from "effect/PubSub";

import { Changes } from "../changes/Changes.ts";
import { McpServers } from "../mcp/McpServers.ts";
import { makeListened } from "./listened.ts";
import { makeServerSession, PROBE, withoutDefects } from "./serverSession.ts";
import type { SubscriptionChanges } from "./subscriptionChanges.ts";
import type { SubscriptionNews } from "./subscriptionNews.ts";
import { SubscriptionStore } from "./SubscriptionStore.ts";
import type { Kept } from "./SubscriptionStore.ts";
import { makeWebhookDelivery } from "./webhookDelivery.ts";

/** Longer than what `SubscriptionStore` takes for a passing failure. */
const PROBLEM = Duration.seconds(61);
const FIRST_PAUSE = Duration.seconds(1);
const LONGEST_PAUSE = Duration.minutes(10);

interface Options {
  readonly subscriptions: SubscriptionChanges;
  readonly news: SubscriptionNews;
  readonly take: (subscription: Kept, event: McpEvent) => Effect.Effect<void>;
}

/**
 * Listens to the servers where threads have subscriptions, with one connection to each. All that has to outlive the
 * process is in the subscriptions.
 */
export const makeListening = Effect.fn("makeListening")(function* (options: Options) {
  const { news } = options;
  const { change, announce } = news;
  const store = yield* SubscriptionStore;
  const { tell } = yield* Changes;
  const servers = yield* McpServers;
  const listened = yield* makeListened();
  const webhooks = yield* makeWebhookDelivery(options);
  const session = yield* makeServerSession({ ...options, webhooks });
  const scope = yield* Effect.scope;
  const connections = yield* FiberMap.make<McpServerName>();

  const serve = Effect.fn("Subscriptions.serve")(function* (server: McpServerName) {
    const changes = yield* news.changes;
    let pause = FIRST_PAUSE;
    while ((yield* listened(server)).length > 0) {
      const before = yield* Clock.currentTimeMillis;
      const failure = yield* session(server).pipe(
        withoutDefects,
        Effect.match({ onFailure: ({ message }) => message, onSuccess: () => undefined }),
      );
      if (failure === undefined) {
        continue;
      }
      yield* Effect.andThen(ask(store.setFailing(server, failure)), announce);
      // It is a problem for people once it lasts, and then no row changes.
      yield* Effect.forkScoped(Effect.delay(tell("subscriptions"), PROBLEM));
      if ((yield* Clock.currentTimeMillis) - before > Duration.toMillis(PROBE)) {
        pause = FIRST_PAUSE;
      }
      // Who subscribes now waits for an answer, so the server is asked at once.
      yield* Effect.timeoutOption(PubSub.take(changes), pause);
      pause = Duration.min(Duration.times(pause, 2), LONGEST_PAUSE);
    }
  }, Effect.scoped);

  /** Those that were listened for at the last look. */
  let before: ReadonlySet<string> = new Set();
  return {
    /** Listens for all that are active, if it does not yet, and to no server that is turned off. */
    begin: Effect.gen(function* () {
      const wanted = yield* listened();
      const ids = new Set(wanted.map(({ id }) => id));
      const isOther = ids.size !== before.size || wanted.some(({ id }) => !before.has(id));
      before = ids;
      // One that goes on would else not hear that a thread was put away.
      yield* isOther ? change : Effect.void;
      for (const server of new Set(wanted.map((one) => one.server))) {
        if (server === LOFT) {
          continue;
        }
        if (yield* servers.isOff(server)) {
          yield* FiberMap.remove(connections, server);
          continue;
        }
        if (yield* FiberMap.has(connections, server)) {
          continue;
        }
        const fiber = yield* FiberMap.run(
          connections,
          server,
          serve(server).pipe(
            withoutDefects,
            Effect.catchTag("McpStoreFailed", () => Effect.sleep(FIRST_PAUSE)),
          ),
        );
        // One may have come while this ended. The connection is not among these any more by then.
        yield* Effect.forkIn(Effect.andThen(Fiber.await(fiber), change), scope);
      }
    }),
    receive: webhooks.handle,
  };
});

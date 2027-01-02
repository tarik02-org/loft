import { ask } from "@loft/database/Store";
import type { McpServerName } from "@loft/domain/McpServer";
import type { SubscriptionId } from "@loft/domain/Subscription";
import type { McpConnection } from "@loft/mcp/McpConnection";
import { McpStoreFailed, McpUnreachable } from "@loft/mcp/McpError";
import type { McpError } from "@loft/mcp/McpError";
import type { McpEvent, McpEventType, McpWebhookTarget } from "@loft/mcp/McpEvents";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Match from "effect/Match";
import * as PubSub from "effect/PubSub";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { McpServers } from "../mcp/McpServers.ts";
import { makeListened } from "./listened.ts";
import type { SubscriptionChanges } from "./subscriptionChanges.ts";
import type { SubscriptionNews } from "./subscriptionNews.ts";
import { SubscriptionStore } from "./SubscriptionStore.ts";
import type { Kept } from "./SubscriptionStore.ts";
import type { WebhookDelivery } from "./webhookDelivery.ts";

/** How often a server is asked whether it is still there: a stream that broke off looks like one that is silent. */
export const PROBE = Duration.minutes(1);
/** How long one whose time is over still gets what happened before, once it is connected. */
const CATCH_UP_MS = 5000;
/** Timers do not take much more than three weeks. */
const LONGEST_SLEEP_MS = Duration.toMillis("1 day");
/** For what is only polite to tell a server. */
const FAREWELL = Duration.seconds(5);

const sleepUntil = Effect.fnUntraced(function* (at: number) {
  for (;;) {
    const left = at - (yield* Clock.currentTimeMillis);
    if (left <= 0) {
      return;
    }
    yield* Effect.sleep(Math.min(left, LONGEST_SLEEP_MS));
  }
});

/** A defect of ours must not leave a thread waiting for what nobody listens to any more. */
export const withoutDefects = Effect.catchDefect((defect) =>
  Effect.andThen(
    Effect.logError("Listening for events broke", { defect }),
    Effect.fail(new McpStoreFailed({ detail: "Loft could not write an event down" })),
  ),
);

type OnStarted = (isMissing: boolean) => Effect.Effect<void>;

interface Options {
  readonly subscriptions: SubscriptionChanges;
  readonly news: SubscriptionNews;
  readonly take: (subscription: Kept, event: McpEvent) => Effect.Effect<void>;
  readonly webhooks: WebhookDelivery;
}

/** Listens to a server over one connection, for all that threads want of it. */
export const makeServerSession = Effect.fn("makeServerSession")(function* ({
  subscriptions,
  news,
  take,
  webhooks,
}: Options) {
  const { announce, changed } = news;
  const store = yield* SubscriptionStore;
  const servers = yield* McpServers;
  const listened = yield* makeListened();

  const byStream = Effect.fnUntraced(function* (subscription: Kept, { events }: McpConnection, onStarted: OnStarted) {
    const { id, cursor, event: name, arguments: input } = subscription;
    yield* events.subscribe({ name, arguments: input, ...(cursor === null ? {} : { cursor }) }).pipe(
      Stream.runForEach(
        Match.valueTags({
          // Without a cursor, a server tells only what happens from now on.
          Started: () => onStarted(cursor === null),
          Event: ({ event }) => take(subscription, event),
          Position: (position) => ask(store.setCursor(id, position.cursor)),
          Gap: () => Effect.andThen(subscriptions.missed(subscription), announce),
        }),
      ),
    );
    return yield* new McpUnreachable({ reason: { _tag: "Closed" }, detail: "it stopped to tell of events" });
  });

  const refuse = (subscription: Kept, { message }: { readonly message: string }) =>
    subscriptions
      .ended(subscription, { reason: "refused", detail: message, told: message })
      .pipe(Effect.andThen(changed));

  /** Until it is over, or the connection fails. */
  const listen = Effect.fn("Subscriptions.listen")(function* (
    subscription: Kept,
    connection: McpConnection,
    webhook: McpWebhookTarget | undefined,
    until: SubscriptionRef.SubscriptionRef<number | null>,
  ) {
    const started = yield* Deferred.make<void>();
    const onStarted: OnStarted = (isMissing) =>
      Effect.gen(function* () {
        if (yield* Deferred.succeed(started, undefined)) {
          yield* subscriptions.started(subscription, isMissing && subscription.startedAt !== null);
          yield* announce;
        }
      });
    const itsTime = Effect.gen(function* () {
      yield* Deferred.await(started);
      const earliest = (yield* Clock.currentTimeMillis) + CATCH_UP_MS;
      yield* SubscriptionRef.changes(until).pipe(
        Stream.changes,
        Stream.switchMap((at) => (at === null ? Stream.never : Stream.fromEffect(sleepUntil(Math.max(at, earliest))))),
        Stream.runHead,
      );
      yield* subscriptions.ended(subscription, { reason: "time", detail: null, told: null });
      yield* changed;
    });
    const byAnyMeans =
      webhook === undefined
        ? byStream(subscription, connection, onStarted)
        : webhooks.keep(subscription, connection, webhook.url, onStarted).pipe(
            Effect.catchTag(["McpRefused", "McpUnsupported"], (error) =>
              Effect.gen(function* () {
                yield* Effect.logWarning("An MCP server sends no events by webhook", {
                  server: subscription.server,
                  error,
                });
                webhooks.doWithout(subscription);
                return yield* byStream(subscription, connection, onStarted);
              }),
            ),
          );
    yield* Effect.raceFirst(byAnyMeans, itsTime).pipe(
      Effect.catchTag(["McpRefused", "McpUnsupported"], (error) => refuse(subscription, error)),
    );
  }, withoutDefects);

  /** One connection, until it fails or nobody needs it. */
  return Effect.fn("Subscriptions.session")(function* (server: McpServerName) {
    const changes = yield* news.changes;
    const connection = yield* servers.connect(server);
    let types = yield* connection.events.types.pipe(
      Effect.catchTag(["McpRefused", "McpUnsupported"], (error) =>
        Effect.as(
          Effect.flatMap(
            listened(server),
            Effect.forEach((one) => refuse(one, error)),
          ),
          [],
        ),
      ),
    );
    yield* Effect.andThen(ask(store.setReached(server)), announce);

    const broken = yield* Deferred.make<never, McpError>();
    yield* connection.events.types.pipe(
      Effect.repeat(Schedule.spaced(PROBE)),
      Effect.catchTag(
        ["McpUnreachable", "McpSignInNeeded", "McpProtocolBroken", "McpRefused", "McpUnsupported", "McpStoreFailed"],
        (error) => Deferred.fail(broken, error),
      ),
      Effect.forkScoped,
    );
    const listeners = new Map<
      SubscriptionId,
      {
        readonly fiber: Fiber.Fiber<void>;
        readonly webhook: McpWebhookTarget | undefined;
        /** When it ends, which may change. */
        readonly until: SubscriptionRef.SubscriptionRef<number | null>;
      }
    >();
    for (;;) {
      const wanted = yield* listened(server);
      const stays = new Set(wanted.map(({ id }) => id).filter((id) => !webhooks.isGivenUp(id)));
      for (const [id, { fiber, webhook }] of listeners) {
        if (!stays.has(id)) {
          yield* Fiber.interrupt(fiber);
          listeners.delete(id);
          if (webhook !== undefined && !webhooks.isGivenUp(id)) {
            // One it goes on to send to is answered with "gone", so nothing is lost if this fails.
            yield* Effect.ignore(Effect.timeoutOption(connection.events.unsubscribeWebhook(webhook), FAREWELL), {
              log: "Debug",
              message: "A webhook was not taken back",
            });
            // One that only rests asks for another.
            yield* ask(store.dropHook(id));
          }
        }
      }
      if (wanted.length === 0) {
        return;
      }
      for (const subscription of wanted) {
        const listener = listeners.get(subscription.id);
        if (listener !== undefined) {
          yield* SubscriptionRef.set(listener.until, subscription.until.at);
          continue;
        }
        const isOf = ({ name }: McpEventType) => name === subscription.event;
        // Somebody waits to hear whether a new one works, and listening itself does not say that a server is away.
        if (subscription.startedAt === null || !types.some(isOf)) {
          types = yield* connection.events.types;
        }
        const type = types.find(isOf);
        if (type === undefined) {
          const names = types.map(({ name }) => name).join(", ");
          const message = `${server} has no event "${subscription.event}". ${names === "" ? "It has none" : `There are: ${names}`}`;
          yield* refuse(subscription, { message });
        } else {
          const webhook = yield* webhooks.targetOf(subscription, type);
          const until = yield* SubscriptionRef.make(subscription.until.at);
          const fiber = yield* listen(subscription, connection, webhook, until).pipe(
            Effect.delay(webhooks.askAgain(subscription.id) ? CATCH_UP_MS : 0),
            Effect.catchTag(["McpUnreachable", "McpSignInNeeded", "McpProtocolBroken", "McpStoreFailed"], (error) =>
              Effect.asVoid(Deferred.fail(broken, error)),
            ),
            Effect.forkScoped,
          );
          listeners.set(subscription.id, { fiber, webhook, until });
        }
      }
      yield* Effect.raceFirst(PubSub.take(changes), Deferred.await(broken));
    }
  }, Effect.scoped);
});

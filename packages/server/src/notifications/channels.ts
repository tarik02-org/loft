import { ask } from "@loft/database/Store";
import { NotFound, Rejected } from "@loft/domain/error";
import { everywhere } from "@loft/domain/Settings";
import { ChannelId } from "@loft/domain/Notification";
import type { PluginId } from "@loft/domain/Plugin";
import type { Channel, Pushed } from "@loft/domain/Notification";
import { usesChannel } from "@loft/domain/NotificationChoice";
import { NotTold } from "@loft/plugin/server/NotificationChannels";
import type { NotificationChannel, NotificationChannels, ToNotify } from "@loft/plugin/server/NotificationChannels";
import { keepLooking } from "@loft/utils/keepLooking";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import { Catalog } from "../catalog/Catalog.ts";
import { PluginRegistry } from "../registry/PluginRegistry.ts";
import { Site } from "../site/Site.ts";
import { NotificationStore } from "./NotificationStore.ts";
import type { ChannelSending } from "./NotificationStore.ts";
import { pauseAfter } from "./saying.ts";
import type { makeSaying } from "./saying.ts";

const channelIdOf = (by: PluginId, name: string | undefined): ChannelId =>
  ChannelId.make(name === undefined ? by : `${by}/${name}`);

export const turnOnChannel = (store: NotificationStore["Service"]): NotificationChannels["Service"]["turnOn"] =>
  Effect.fn("turnOnChannel")(function* ({ id: by }, name) {
    const id = channelIdOf(by, name);
    const isChosen = (yield* ask(store.channels)).some((one) => one.id === id);
    yield* isChosen ? Effect.void : ask(store.setChannel(id, "all"));
  });

/** How long a plugin may take for one. */
const PATIENCE = Duration.seconds(20);
const AT_ONCE = 8;
/** Longer than a try takes, so that no other server begins with it meanwhile. */
const BUSY = 60_000;
const LOOK_AGAIN = 60_000;
const AFTER_FAILURE = "5 seconds";
/** By then, about six hours, what was told is old, and one that cannot be taken back stays where it is. */
const MOST_TRIES = 16;

/** A plugin that takes too long, or breaks, has not told it. */
const within = <A>(id: ChannelId, work: Effect.Effect<A, NotTold>): Effect.Effect<A, NotTold> =>
  work.pipe(
    Effect.timeoutOrElse({
      duration: PATIENCE,
      orElse: () => Effect.fail(new NotTold({ detail: "The plugin took too long", isFinal: false })),
    }),
    Effect.catchDefect((defect) =>
      Effect.logError("A channel for notifications broke", { channel: id, defect }).pipe(
        Effect.andThen(Effect.fail(new NotTold({ detail: "Something went wrong in the plugin", isFinal: false }))),
      ),
    ),
  );

/** Ways of plugins to a person beside browsers: they are told the same, or a part of it. */
export const makeChannels = Effect.fn("makeChannels")(function* (say: Effect.Success<ReturnType<typeof makeSaying>>) {
  const store = yield* NotificationStore;
  const catalog = yield* Catalog;
  const { home } = yield* Site;
  const added = (yield* PluginRegistry).channels;
  const channelsNow = Effect.map(
    added.all,
    (all) =>
      new Map(
        all.map(({ by, thing }) => {
          const { name, of = by } = thing;
          return [channelIdOf(by, name), { ...thing, of }];
        }),
      ),
  );
  const news = yield* Queue.sliding<void>(1);
  const poke = Effect.asVoid(Queue.offer(news, undefined));
  yield* added.changes.pipe(
    Stream.runForEach(() => poke),
    Effect.forkScoped,
  );

  const sendOne = Effect.fnUntraced(function* (sending: ChannelSending) {
    const { channel: id, mark, tries, isOver, tells } = sending;
    const channel = (yield* channelsNow).get(id);
    if (channel === undefined) {
      return yield* ask(store.tryChannelLater(sending, pauseAfter(tries)));
    }
    const said = isOver ? undefined : yield* say(sending, { id, tells });
    const work =
      said !== undefined
        ? channel.tell({
            threadId: said.threadId,
            kind: said.kind,
            title: said.message.title,
            body: said.message.body,
            url: `${home}${said.message.path}`,
            isQuiet: said.message.isQuiet,
            before: mark ?? undefined,
          })
        : mark === null
          ? Effect.undefined
          : Effect.as(channel.takeBack(mark), undefined);
    yield* within(id, work).pipe(
      Effect.matchEffect({
        onSuccess: Effect.fnUntraced(function* (told) {
          yield* ask(store.settleOnChannel(sending, told ?? null));
          if (told !== undefined) {
            yield* ask(store.reachedByChannel(id));
          }
        }),
        onFailure: Effect.fnUntraced(function* ({ detail, isFinal }) {
          yield* Effect.logWarning("A channel did not take a notification", { channel: id, detail });
          yield* ask(
            isFinal || tries >= MOST_TRIES
              ? // What stands there from before is still to be taken back.
                store.settleOnChannel(sending, said === undefined ? null : mark)
              : store.tryChannelLater(sending, pauseAfter(tries)),
          );
        }),
      }),
    );
  });

  /** Something that is of no thread, and that nobody takes back. */
  const tellApart = Effect.fnUntraced(function* (
    id: ChannelId,
    channel: Pick<NotificationChannel, "tell">,
    { title, body, url }: Pick<ToNotify, "title" | "body" | "url">,
  ) {
    const one = { threadId: undefined, kind: undefined, title, body, url, isQuiet: false, before: undefined };
    yield* within(id, channel.tell(one));
    yield* ask(store.reachedByChannel(id));
  });

  const round = Effect.gen(function* () {
    const ids = [...(yield* channelsNow).keys()];
    const claimed = yield* ask(store.claimForChannels(ids, AT_ONCE, BUSY));
    yield* Effect.forEach(
      claimed,
      (sending) =>
        sendOne(sending).pipe(
          Effect.catchDefect((defect) => Effect.logError("A notification was not sent", { defect })),
        ),
      { concurrency: AT_ONCE, discard: true },
    );
    return claimed.length === AT_ONCE ? 0 : Math.min(LOOK_AGAIN, (yield* ask(store.untilChannels(ids))) ?? LOOK_AGAIN);
  });

  return {
    /** Says that there may be something to tell, or to take back. */
    poke,
    list: Effect.gen(function* () {
      const known = new Map((yield* ask(store.channels)).map((one) => [one.id, one]));
      return yield* Effect.forEach([...(yield* channelsNow)], ([id, { title, of, isReady }]) =>
        Effect.map(isReady, (ready): Channel => {
          const { tells = null, toldAt = null } = known.get(id) ?? {};
          return { id, of, title, isReady: ready, tells, toldAt };
        }),
      );
    }),
    set: (id: ChannelId, tells: Channel["tells"]) => ask(store.setChannel(id, tells)),
    try: Effect.fn("Notifications.tryChannel")(function* (id: ChannelId) {
      const channel = (yield* channelsNow).get(id);
      if (channel === undefined) {
        return yield* new NotFound({ entity: "Plugin", id });
      }
      yield* Effect.catchTag(
        tellApart(id, channel, { title: "Loft", body: "Notifications work here", url: home }),
        "NotTold",
        ({ detail }) => new Rejected({ reason: { _tag: "Unavailable" }, detail }),
      );
    }),
    /** News without a thread follows the choice for Everywhere. */
    tell: Effect.fn("Notifications.tellChannels")(function* ({
      path,
      ...said
    }: Pick<Pushed, "title" | "body" | "path">) {
      const channels = yield* channelsNow;
      const active = everywhere(yield* catalog.defaults).notificationChannels?.value ?? "all";
      yield* Effect.forEach(
        (yield* ask(store.channels)).filter(({ id }) => usesChannel(active, id)),
        ({ id }) => {
          const channel = channels.get(id);
          return channel === undefined
            ? Effect.void
            : Effect.ignore(tellApart(id, channel, { ...said, url: `${home}${path}` }), {
                log: "Warn",
                message: "A channel did not take a notification",
              });
        },
        { concurrency: AT_ONCE, discard: true },
      );
    }),
    work: keepLooking({
      round,
      news: Queue.take(news),
      broken: "Channels were not told",
      afterBroken: AFTER_FAILURE,
    }),
  };
});

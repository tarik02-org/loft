import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import type { Told } from "@loft/domain/Notification";
import { layersOf, resolve } from "@loft/domain/Settings";
import type { ProviderId } from "@loft/domain/Template";
import { keepLooking } from "@loft/utils/keepLooking";
import * as Plural from "@loft/utils/Plural";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import { Catalog } from "../catalog/Catalog.ts";
import { Changes } from "../changes/Changes.ts";
import { EnvironmentProviders } from "../environments/EnvironmentProviders.ts";
import { MachineStore } from "../environments/MachineStore.ts";
import { MachineStoreLive } from "../environments/MachineStoreLive.ts";
import type { MakingRoom } from "../environments/MakingRoom.ts";
import { Notifications } from "./Notifications.ts";
import { RoomTold } from "./RoomTold.ts";

const LOOK_AGAIN = Duration.minutes(1);

/** One that is awake goes to sleep by then, if nobody works in it, and may be archived. */
const MAY_CHANGE = Duration.toMillis("30 minutes");

const isNews = ({ until, stuck, toldAt }: MakingRoom, now: number): boolean =>
  until === null && toldAt === null && stuck !== null && (stuck.why !== "nothing" || now - stuck.at >= MAY_CHANGE);

const saysOf = (unsaved = 0): string =>
  unsaved === 0
    ? "Its disk is almost full, and Loft can't make more room"
    : `Its disk is almost full. ${Plural.count(unsaved, "sandbox", "sandboxes")} there would lose work if Loft archived them`;

export const makeRoomTold = Effect.fn("makeRoomTold")(function* () {
  const store = yield* MachineStore;
  const catalog = yield* Catalog;
  const providers = yield* EnvironmentProviders;
  const notifications = yield* Notifications;
  const { topics } = yield* Changes;
  const atomically = yield* makeAtomically;

  const choiceNow = Effect.map(
    catalog.settings,
    (settings) => resolve(layersOf(settings, undefined, [])).notifications,
  );
  /** Nothing of a server that is away: nobody knows how it does. */
  const newsOf = Effect.fnUntraced(function* ({ provider, stuck }: MakingRoom, at: number) {
    const choice = yield* choiceNow;
    const { name } = (yield* providers.all).find(({ id, away }) => id === provider && away === undefined) ?? {};
    if (name === undefined || choice.get("asks")?.value === false) {
      return undefined;
    }
    const isNamed = choice.get("names")?.value !== false;
    const tag = `room:${provider}`;
    const news: Told = {
      id: `${tag}:${at}`,
      tag,
      threadId: null,
      kind: "asks",
      title: isNamed ? name : "Loft",
      body: isNamed ? saysOf(stuck?.unsaved) : "Loft needs you",
      path: UrlPath.make`/environments?row=${provider}`,
      at,
    };
    return news;
  });

  /** Another server may do the same: who notes it tells it. */
  const take = Effect.fnUntraced(function* (provider: ProviderId, toldAt: number) {
    let isOurs = false;
    yield* store.changeRoom(provider, (room) => {
      isOurs = room !== undefined && isNews(room, toldAt);
      return isOurs && room !== undefined ? { ...room, toldAt } : undefined;
    });
    return isOurs;
  });

  const round = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    for (const room of (yield* ask(store.rooms)).filter((one) => isNews(one, now))) {
      const news = yield* newsOf(room, now);
      if (news !== undefined && (yield* take(room.provider, now).pipe(atomically, orDieAway))) {
        yield* notifications.tell(news);
      }
    }
    return LOOK_AGAIN;
  });

  const news = yield* Queue.sliding<void>(1);
  yield* topics.pipe(
    Stream.filter((all) => all.includes("environmentProviders")),
    Stream.runForEach(() => Queue.offer(news, undefined)),
    Effect.forkScoped({ startImmediately: true }),
  );
  yield* keepLooking({
    round,
    news: Queue.take(news),
    broken: "It was not looked whether a server has no room",
    afterBroken: LOOK_AGAIN,
  }).pipe(Effect.forkScoped);

  return RoomTold.of({
    told: Effect.gen(function* () {
      const all = yield* Effect.forEach(yield* ask(store.rooms), (room) =>
        room.until !== null || room.toldAt === null ? Effect.undefined : newsOf(room, room.toldAt),
      );
      return all.filter((one) => one !== undefined);
    }),
  });
});

export const RoomToldLive = Layer.effect(RoomTold, makeRoomTold()).pipe(Layer.provide(MachineStoreLive));

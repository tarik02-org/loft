import { makeMoment } from "@loft/database/Moment";
import { ask } from "@loft/database/Store";
import { MANY } from "@loft/domain/Notification";
import type { ChannelId, ChannelTells, Pushed } from "@loft/domain/Notification";
import { usesChannel } from "@loft/domain/NotificationChoice";
import type { ActiveChannels, NotificationKind } from "@loft/domain/NotificationChoice";
import type { ThreadId } from "@loft/domain/Thread";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

import { ThreadStore } from "../history/ThreadStore.ts";
import { Projects } from "../projects/Projects.ts";
import { NotificationStore } from "./NotificationStore.ts";
import type { StoredSend, StoredTold, ToTell } from "./NotificationStore.ts";

/** That something is done, or failed, is old by then, and is found in the app. */
const NEWS_LASTS = Duration.toMillis(Duration.hours(6));
/** What is asked is so for as long as nobody answers, but a device that is off for days is not to be woken by it. */
export const ASKED_LASTS = Duration.toMillis(Duration.days(1));

const FIRST_PAUSE = 5000;
export const LONGEST_PAUSE = Duration.toMillis(Duration.hours(1));
/** How long until something is tried again that failed so many times. */
export const pauseAfter = (tries: number): number => Math.min(LONGEST_PAUSE, FIRST_PAUSE * 2 ** (tries - 1));

/** How what was told of a thread is to be said now; nothing if it is not so any more. */
export type StillOf = (told: StoredTold, channel?: ChannelId) => Effect.Effect<ToTell | undefined>;

export interface Saying {
  readonly message: Pushed;
  /** Nothing where it is of many together. */
  readonly threadId: ThreadId | undefined;
  readonly kind: NotificationKind | undefined;
  /** For how long it is worth telling. */
  readonly lasts: number;
  readonly isUrgent: boolean;
}

export const makeVisibility = Effect.fn("makeVisibility")(function* () {
  const threads = yield* ThreadStore;
  const projects = yield* Projects;

  // A shared tag can span projects. Check their choices once each, without reading every conversation.
  return Effect.fnUntraced(function* (all: ReadonlyArray<StoredTold>) {
    const visible = new Map<ThreadId, ActiveChannels>();
    for (const thread of yield* ask(threads.some(all.map(({ threadId }) => threadId)))) {
      const settings = yield* projects.settingsOf(thread).pipe(Effect.catchTag("NotFound", () => Effect.undefined));
      if (settings !== undefined) {
        visible.set(thread.id, settings.notificationChannels?.value ?? "all");
      }
    }
    return visible;
  });
});

/** What something on its way is to say, if that is still so. */
export const makeSaying = Effect.fn("makeSaying")(function* (stillOf: StillOf) {
  const store = yield* NotificationStore;
  const visibility = yield* makeVisibility();
  return Effect.fnUntraced(function* (
    { tag, toldId, isQuiet }: Pick<StoredSend, "tag" | "toldId" | "isQuiet">,
    channel?: { readonly id: ChannelId; readonly tells: ChannelTells },
  ): Effect.fn.Return<Saying | undefined> {
    const now = yield* Clock.currentTimeMillis;
    const lastsStill = ({ kind, toldAt }: StoredTold) => (kind === "asks" ? ASKED_LASTS : toldAt + NEWS_LASTS - now);
    const tells = channel?.tells ?? "all";
    const all = (yield* ask(store.standing)).filter(
      (one) => lastsStill(one) > 0 && (tells === "all" || one.kind === tells),
    );

    let standing = all;
    if (tag === MANY && channel !== undefined) {
      const visible = yield* makeMoment().within(visibility(all));
      standing = all.filter(({ threadId }) => usesChannel(visible.get(threadId) ?? [], channel.id));
    }
    const candidates = standing.filter(({ id, isMany }) => (tag === MANY ? isMany : id === toldId));

    for (const told of candidates) {
      const still = yield* stillOf(told, channel?.id);
      if (still !== undefined) {
        // As it is said now: a try may come late, when the person has turned off that threads are named.
        const { title, body, path } = still;
        const count = standing.length;
        const areMany = tag === MANY && count > 1;
        return {
          message: areMany
            ? { id: toldId, tag, title: "Loft", body: `${count} threads need you`, path: "/", isQuiet }
            : { id: toldId, tag, title, body, path, isQuiet },
          threadId: areMany ? undefined : told.threadId,
          kind: areMany ? undefined : told.kind,
          lasts: lastsStill(told),
          isUrgent: told.kind === "asks",
        };
      }
    }
    return undefined;
  });
});

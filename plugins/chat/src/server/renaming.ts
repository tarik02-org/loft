import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import { NotAccepted } from "effect/chat/ChatHandler";
import * as ChatThread from "effect/chat/ChatThread";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";

import type { ConnectionId } from "../contract/Chat.ts";
import type { ChatChanges, ChatConnection, MovedChannel } from "../contract/Connections.ts";
import type { About } from "../rules.ts";
import { ChatStore } from "./ChatStore.ts";
import type { Groups } from "./groups.ts";
import { threadAt } from "./store/ties.ts";

interface RenamingOptions {
  readonly groups: Pick<Groups, "renamed">;
  /** Has what waited given to its thread. */
  readonly stir: Effect.Effect<void>;
}

/** Fails if it could not be done, so that the service comes with it again. */
const accepted = <A, E>(effect: Effect.Effect<A, E>) =>
  effect.pipe(
    Effect.tapCause((cause) =>
      Effect.logWarning("A channel has another ID, and Loft did not take that", { error: cause }),
    ),
    // BOUNDARY: Only acknowledge a completed channel move; even a store defect must leave it available for redelivery.
    Effect.catchCause(() => Effect.fail(new NotAccepted({}))),
  );

/** Has a channel that a service calls by another ID go on as the one that it was. */
export const makeRenaming = Effect.fn("makeRenaming")(function* ({ groups, stir }: RenamingOptions) {
  const store = yield* ChatStore;
  const atomically = yield* makeAtomically();

  /**
   * Where the thread goes on that the new ID has by now: below the last message that came to it, or, if another one is
   * there, below one that never was.
   */
  const asideOf = Effect.fnUntraced(function* (id: ConnectionId, { to, messageNow, below }: MovedChannel) {
    const newer = yield* store.ties.at(id, ChatThread.toString(to));
    for (const lastId of newer === undefined ? [] : [newer.lastId, messageNow(newer.lastId)]) {
      if ((yield* store.ties.at(id, ChatThread.toString(below(lastId)))) === undefined) {
        return below(lastId);
      }
    }
    return null;
  });

  /** What the person has said of the new one since then holds. */
  const saysNow = Effect.fnUntraced(function* (id: ConnectionId, from: string, to: string) {
    const rules = yield* store.rules.of(id);
    const [before, now] = [from, to].map((place) => {
      const about: About = { _tag: "Place", place };
      return { about, says: rules.find((rule) => Equal.equals(rule.about, about))?.says ?? {} };
    });
    if (before !== undefined && now !== undefined && Object.keys(before.says).length > 0) {
      yield* store.rules.set(id, { about: now.about, says: { ...before.says, ...now.says } });
      yield* store.rules.set(id, { about: before.about, says: {} });
    }
  });

  const groupNow = Effect.fnUntraced(function* (id: ConnectionId, from: string, to: string) {
    const all = yield* store.groups.of(id);
    const [before, now] = [from, to].map((place) => all.find((one) => one.place === place));
    if (before === undefined) {
      return;
    }
    if (now === undefined) {
      yield* store.groups.isThere(id, to, before.name);
      yield* before.messageId === null ? Effect.void : store.groups.asked(id, to, before.messageId);
    }
    yield* store.groups.isGone(id, from);
  });
  /** By which people choose it, for as long as nobody has written there again. */
  const nameNow = Effect.fnUntraced(function* (id: ConnectionId, from: string, to: string) {
    const all = yield* store.rules.known(id);
    const at = (place: string) => all.find(({ about }) => about._tag === "Place" && about.place === place);
    const before = at(from);
    if (before !== undefined && at(to) === undefined) {
      yield* store.rules.know(id, { ...before, about: { _tag: "Place", place: to } });
    }
  });

  return (connection: ChatConnection): Pick<ChatChanges["Service"], "channels" | "moved"> => {
    const { id } = connection;
    return {
      channels: accepted(Effect.map(ask(store.channels.all(id)), (all) => all.map(threadAt))),
      moved: (channel) => {
        const [from, to] = [ChatThread.toString(channel.from), ChatThread.toString(channel.to)];
        return Effect.gen(function* () {
          const aside = yield* asideOf(id, channel);
          yield* saysNow(id, from, to);
          yield* groupNow(id, from, to);
          yield* nameNow(id, from, to);
          yield* store.channels.rename(id, { ...channel, aside });
        }).pipe(atomically, orDieAway, groups.renamed(connection, channel), Effect.andThen(stir), accepted);
      },
    };
  };
});

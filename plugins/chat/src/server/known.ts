import { ask } from "@loft/database/Store";
import * as ChatThread from "effect/chat/ChatThread";
import * as Effect from "effect/Effect";

import type { Known } from "../ChatRpcs.ts";
import type { ConnectionId } from "../contract/Chat.ts";
import type { ChatConnection } from "../contract/Connections.ts";
import { keyOf } from "../rules.ts";
import { ChatStore } from "./ChatStore.ts";

/** Whoever asks has all else already. */
const SAYS_WITHIN = "5 seconds";
const asKnown = ({ place, name }: { readonly place: string; readonly name: string }): Known => ({
  about: { _tag: "Place", place },
  name,
  kind: null,
});

/** Whom and what a rule of a connection can be about, each once: who has written there, and the channels it is in. */
export const makeKnown = Effect.fn("makeKnown")(function* (connections: Effect.Effect<ReadonlyArray<ChatConnection>>) {
  const store = yield* ChatStore;
  /** Those that the bot is in, as far as the service says it now: also where nobody has written to it. */
  const channelsOf = Effect.fnUntraced(function* (id: ConnectionId) {
    const { channels } = (yield* connections).find((one) => one.id === id) ?? {};
    return channels === undefined
      ? []
      : yield* channels.pipe(
          Effect.map((all) => all.map(({ thread, name }) => asKnown({ place: ChatThread.toString(thread), name }))),
          Effect.timeout(SAYS_WITHIN),
          Effect.tapError((error) => Effect.logWarning("Which channels a bot is in is not known now", { error })),
          Effect.orElseSucceed(() => []),
        );
  });
  return Effect.fnUntraced(function* (id: ConnectionId, scope: "recent" | "all" = "recent") {
    const known = yield* ask(store.rules.known(id, scope));
    const joined = (yield* ask(store.groups.of(id))).map(asKnown);
    const all = [...known, ...joined, ...(yield* channelsOf(id))];
    const seen = new Set<string>();
    return all.filter(({ about }) => {
      const key = keyOf(about);
      if (seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    });
  });
});

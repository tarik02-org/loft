import { ask } from "@loft/database/Store";
import type { McpServerName } from "@loft/domain/McpServer";
import * as Effect from "effect/Effect";

import { PutAway } from "../threads/PutAway.ts";
import { SubscriptionStore } from "./SubscriptionStore.ts";

/** The subscriptions that somebody listens for now, of all servers or one: those of threads that are put away rest. */
export const makeListened = Effect.fn("makeListened")(function* () {
  const store = yield* SubscriptionStore;
  const putAway = yield* PutAway;
  return Effect.fnUntraced(function* (server?: McpServerName) {
    const active = yield* ask(store.kept({ state: "active", ...(server === undefined ? {} : { server }) }));
    const away = yield* putAway.among([...new Set(active.map(({ threadId }) => threadId))]);
    return active.filter(({ threadId }) => !away.has(threadId));
  });
});

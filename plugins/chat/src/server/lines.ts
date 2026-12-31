import { ask } from "@loft/database/Store";
import type { Chat } from "effect/chat/Chat";
import type { Registry } from "effect/chat/ChatAdapter";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import type { ConnectionId } from "../contract/Chat.ts";
import type { ChatConnection } from "../contract/Connections.ts";
import { ChatStore } from "./ChatStore.ts";
import type { Tie } from "./store/ties.ts";

/** What sends to a connection. */
export interface Line {
  readonly connection: ChatConnection;
  readonly services: Context.Context<Chat | Registry>;
  /** The account of the owner there, for services that show a text to somebody while it is written. */
  readonly recipient: string | undefined;
}

export interface LinesOptions {
  readonly connections: Effect.Effect<ReadonlyArray<ChatConnection>>;
  readonly outgoing: (connection: ChatConnection) => Layer.Layer<Chat | Registry>;
}

/** What sends to the connections of places, each made once and kept until the scope closes or the connection is another one. */
export const makeLines = Effect.fn("makeLines")(function* ({ connections, outgoing }: LinesOptions) {
  const store = yield* ChatStore;
  const scope = yield* Effect.scope;
  const lines = new Map<ConnectionId, Line>();

  const connectionOf = ({ connectionId }: Tie) =>
    Effect.map(connections, (all) => all.find(({ id }) => id === connectionId));
  return {
    connectionOf,
    lineOf: Effect.fnUntraced(function* (tie: Tie) {
      const connection = yield* connectionOf(tie);
      const known = lines.get(tie.connectionId);
      if (connection === undefined || known?.connection === connection) {
        return connection === undefined ? undefined : known;
      }
      const services = yield* Layer.buildWithScope(outgoing(connection), scope);
      const line: Line = { connection, services, recipient: (yield* ask(store.owners.of(connection.id)))?.userId };
      lines.set(connection.id, line);
      return line;
    }),
  };
});

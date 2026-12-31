import { asked, orDieAway } from "@loft/database/Store";
import { THREAD_SET } from "@loft/domain/McpServer";
import type { CredentialRef } from "@loft/domain/Credential";
import type { McpServer, McpServerName } from "@loft/domain/McpServer";
import type { ThreadId } from "@loft/domain/Thread";
import { NO_ZONE } from "@loft/domain/Zones";
import type { McpConnection } from "@loft/mcp/McpConnection";
import type { McpError } from "@loft/mcp/McpError";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";

import { seenOf } from "../mcp/seen.ts";
import { ThreadServerStore } from "../mcp/ThreadServerStore.ts";
import type { ThreadServer } from "../mcp/ThreadServerStore.ts";

/** One of these as others know MCP servers. */
export const asServer = ({ name, at, credential }: ThreadServer): McpServer => ({
  name,
  title: name,
  at,
  signIn: credential === null ? { _tag: "None" } : { _tag: "Credential", ref: credential },
  zones: NO_ZONE,
});

/** What it was given: with these it can do more than the agent could by itself where it runs. */
export const credentialsOf = ({
  at,
  credential,
}: Pick<ThreadServer, "at" | "credential">): ReadonlyArray<CredentialRef> => [
  ...new Set([
    ...(credential === null ? [] : [credential]),
    ...(at._tag === "Command" ? Object.values(at.credentials) : []),
  ]),
];

/**
 * What rules call a tool of one: by where the server is too, so that what is said of it holds for no other one that some
 * agent has given the same name.
 */
export const targetOf = (
  { name, at }: Pick<ThreadServer, "name" | "at">,
  environment: string | undefined,
  tool: string,
): string => `${THREAD_SET}/${name}@${at._tag === "Address" ? new URL(at.url).host : (environment ?? "")}/${tool}`;

/** The MCP servers that the agent of a thread has connected itself. They are read once: nobody else changes them. */
export const makeOwnServers = Effect.fn("makeOwnServers")(function* (threadId: ThreadId) {
  const store = yield* ThreadServerStore;
  let all = yield* orDieAway(asked(store.ofThread(threadId)));

  return {
    list: () => all,
    find: (name: string) => all.find((server) => server.name === name),
    put: Effect.fnUntraced(function* (server: Omit<ThreadServer, "threadId" | "seen">) {
      const next = { ...server, threadId, seen: null };
      yield* orDieAway(asked(store.put(next)));
      all = [...all.filter(({ name }) => name !== server.name), next];
      return next;
    }),
    remove: Effect.fnUntraced(function* (name: McpServerName) {
      yield* orDieAway(asked(store.remove(threadId, name)));
      all = all.filter((server) => server.name !== name);
    }),
    /** Learns what tools it has, and answers whether these are others than before. */
    hear: Effect.fnUntraced(function* (
      server: ThreadServer,
      connection: McpConnection,
    ): Effect.fn.Return<boolean, McpError> {
      const seen = yield* seenOf(connection);
      const before = all.find(({ name, callId }) => name === server.name && callId === server.callId);
      // The same object for the same, so that nothing is installed anew.
      if (before === undefined || Equal.equals(before.seen, seen)) {
        return false;
      }
      // At once, as it may be heard twice at the same time: who connects it asks, and so does what follows its changes.
      all = [...all.filter((one) => one !== before), { ...before, seen }];
      yield* orDieAway(asked(store.see(server, seen)));
      return true;
    }),
  };
});
export type OwnServers = Effect.Success<ReturnType<typeof makeOwnServers>>;

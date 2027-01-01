import { environmentOf } from "@loft/domain/McpServer";
import type { McpServer } from "@loft/domain/McpServer";
import type * as Thread from "@loft/domain/Thread";
import * as Tool from "@loft/engine/Tool";
import * as Effect from "effect/Effect";

import { Catalog } from "../catalog/Catalog.ts";
import { Folders } from "../folders/Folders.ts";
import { Machines } from "../machines/Machines.ts";
import { Places } from "./Places.ts";

/** What a thread has to do with the environments of its MCP servers. */
export const makeServerPlaces = Effect.fn("makeServerPlaces")(function* (
  thread: Pick<Thread.Thread, "id" | "projectId">,
) {
  const catalog = yield* Catalog;
  const folders = yield* Folders;
  const machines = yield* Machines;
  const places = yield* Places;

  const of = Effect.fnUntraced(function* ({ at }: Pick<McpServer, "at">) {
    const id = environmentOf(at);
    return id === undefined ? undefined : yield* Effect.catchTag(catalog.environment(id), "NotFound", Tool.toFailure);
  });

  return {
    /** Where it is; nothing for one at an address. */
    of,
    /** Fails before anybody is asked for what cannot work. */
    canBeUsed: Effect.fnUntraced(function* (server: McpServer) {
      const environment = yield* of(server);
      if (environment !== undefined) {
        yield* (yield* places.named(thread.id, environment.name)).canBeUsed;
      }
    }),
    /** Wakes it as a command does, and keeps it awake until the scope closes. */
    awake: Effect.fnUntraced(function* (server: McpServer) {
      const environment = yield* of(server);
      if (environment !== undefined) {
        const waits = yield* Tool.CallWaits;
        yield* Effect.catchTag(waits(machines.use(environment)), "EnvironmentUnavailable", Tool.toFailure);
      }
    }),
    /** Where commands of the thread begin there. */
    folder: Effect.fnUntraced(function* (server: McpServer) {
      const environment = yield* Effect.orDie(of(server));
      return environment === undefined ? undefined : (yield* folders.beginOf(thread, environment))?.path;
    }),
  };
});

import type { Standing } from "@loft/domain/Equipment";
import { NotFound } from "@loft/domain/error";
import { atAddress, placeOf, McpServerName } from "@loft/domain/McpServer";
import type { McpServer } from "@loft/domain/McpServer";
import { standingIn } from "@loft/domain/Instance";
import type { ProjectId } from "@loft/domain/Project";
import { ALL_ZONES, NO_ZONE } from "@loft/domain/Zones";
import { connectHttp } from "@loft/mcp/connect";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as RcMap from "effect/RcMap";

import { instanceOf } from "../../../src/mcp/instance.ts";
import { McpServers } from "../../../src/mcp/McpServers.ts";
import { Projects } from "../../../src/projects/Projects.ts";
import type { Whose } from "../../../src/projects/Projects.ts";

/** The servers a person has, which stay when Loft starts anew. */
export const makeServers = () => {
  const servers = new Map<McpServerName, McpServer>();
  let connections = 0;
  let going = 0;
  const layer = Layer.effect(
    McpServers,
    Effect.gen(function* () {
      const projects = yield* Projects;
      const list = Effect.sync(() => [...servers.values()]);
      const open = yield* RcMap.make({
        lookup: Effect.fnUntraced(function* (name: McpServerName) {
          const server = servers.get(name);
          if (server === undefined) {
            return yield* new NotFound({ entity: "McpServer", id: name });
          }
          connections += 1;
          yield* Effect.acquireRelease(
            Effect.sync(() => (going += 1)),
            () => Effect.sync(() => (going -= 1)),
          );
          return yield* connectHttp({ name, url: placeOf(server.at), privateHosts: ["127.0.0.1"] });
        }),
      });
      const standing = Effect.fnUntraced(function* (
        id: ProjectId,
        whose: Whose | undefined,
        wanted: ReadonlyArray<Standing>,
      ) {
        const { view } = yield* projects.equipped(id, whose);
        // They are in no zone, which here is in all.
        return (yield* list).filter((server) =>
          wanted.includes(standingIn(view, { ...instanceOf(server), zones: ALL_ZONES }).standing),
        );
      });
      return McpServers.of({
        list,
        isOff: () => Effect.succeed(false),
        usable: (id, whose) => standing(id, whose, ["here"]),
        reachable: (id, whose) => standing(id, whose, ["here", "demand"]),
        connect: (name) => RcMap.get(open, name),
        renew: (name) => RcMap.invalidate(open, name),
      });
    }),
  );
  return {
    layer,
    /** How often one was connected to. */
    connections: () => connections,
    /** How many there are now. */
    open: () => going,
    add: (name: string, url: string) => {
      const server = McpServerName.make(name);
      servers.set(server, {
        name: server,
        title: name,
        at: atAddress(url, true),
        signIn: { _tag: "None" },
        zones: NO_ZONE,
      });
      return server;
    },
    remove: (name: McpServerName) => servers.delete(name),
  };
};

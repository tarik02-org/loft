import { MCP } from "@loft/domain/Equipment";
import { environmentOf } from "@loft/domain/McpServer";
import type { McpServer, McpServerName } from "@loft/domain/McpServer";
import type { Standing } from "@loft/domain/Equipment";
import type { NotFound } from "@loft/domain/error";
import { standingIn } from "@loft/domain/Instance";
import type * as Project from "@loft/domain/Project";
import type { McpConnection } from "@loft/mcp/McpConnection";
import { McpUnreachable } from "@loft/mcp/McpError";
import type { McpError } from "@loft/mcp/McpError";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as RcMap from "effect/RcMap";
import * as Stream from "effect/Stream";

import { TurnedOff } from "../equipment/TurnedOff.ts";
import { Projects } from "../projects/Projects.ts";
import type { Whose } from "../projects/Projects.ts";
import { instanceOf } from "./instance.ts";
import { McpRegistry } from "./McpRegistry.ts";
import { McpServers } from "./McpServers.ts";
import { openMcp } from "./open.ts";

export const makeMcpServers = Effect.fn("makeMcpServers")(function* () {
  const registry = yield* McpRegistry;
  const projects = yield* Projects;
  const turnedOff = yield* TurnedOff;
  const isOff = Effect.fnUntraced(function* (name: string) {
    return yield* turnedOff.has({ page: MCP, row: name });
  });

  // By all that is said of a server, so one that was changed is connected to anew.
  const connections: RcMap.RcMap<McpServer, McpConnection, McpError> = yield* RcMap.make({
    lookup: Effect.fnUntraced(function* (server: McpServer) {
      const connection = yield* openMcp(server, {
        onBroken: Effect.suspend(() => RcMap.invalidate(connections, server)),
      });
      // Lists are kept for as long as a server said, and it tells of a change only to who listens.
      yield* Effect.forkScoped(
        Effect.ignore(Stream.runDrain(connection.changes), {
          log: "Debug",
          message: "An MCP server does not tell of its changes any more",
        }),
      );
      return connection;
    }),
    // A program in an environment runs for as long as somebody has a use for it.
    idleTimeToLive: ({ at }: McpServer) => (at._tag === "Address" ? Duration.minutes(5) : Duration.seconds(5)),
  });

  const standing = Effect.fnUntraced(function* (
    id: Project.ProjectId,
    whose: Whose | undefined,
    standings: ReadonlyArray<Standing>,
  ): Effect.fn.Return<ReadonlyArray<McpServer>, NotFound> {
    const { view, environments } = yield* projects.equipped(id, whose);
    const isThere = ({ at }: McpServer) => {
      const where = environmentOf(at);
      return where === undefined || environments.some((environment) => environment.id === where);
    };
    return yield* Effect.filter(yield* registry.list, (server) =>
      Effect.map(
        isOff(server.name),
        (off) => !off && isThere(server) && standings.includes(standingIn(view, instanceOf(server)).standing),
      ),
    );
  });

  // What goes on over one that is turned off comes to its end, and the next who wants it is refused.
  yield* turnedOff.changes.pipe(
    Stream.runForEach(
      Effect.fnUntraced(function* () {
        for (const server of yield* registry.list) {
          yield* (yield* isOff(server.name)) ? RcMap.invalidate(connections, server) : Effect.void;
        }
      }),
    ),
    Effect.forkScoped,
  );

  const list = registry.list;
  const usable: McpServers["Service"]["usable"] = Effect.fn("McpServers.usable")((id, whose) =>
    standing(id, whose, ["here"]),
  );
  const reachable: McpServers["Service"]["reachable"] = Effect.fn("McpServers.reachable")((id, whose) =>
    standing(id, whose, ["here", "demand"]),
  );

  const connect = Effect.fn("McpServers.connect")(function* (name: McpServerName) {
    const server = yield* registry.get(name);
    return (yield* isOff(name))
      ? yield* new McpUnreachable({ reason: { _tag: "Off" }, detail: "it is turned off" })
      : yield* RcMap.get(connections, server);
  });

  const renew = Effect.fn("McpServers.renew")(function* (name: McpServerName) {
    yield* RcMap.invalidate(connections, yield* registry.get(name));
  });

  return McpServers.of({ list, isOff, usable, reachable, connect, renew });
});

export const McpServersLive = Layer.effect(McpServers, makeMcpServers());

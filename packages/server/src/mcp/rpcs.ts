import { McpRpcs } from "@loft/domain/McpRpcs";
import * as Effect from "effect/Effect";
import * as RpcServer from "effect/rpc/RpcServer";

import { addressNow } from "../site/originNow.ts";
import { Site } from "../site/Site.ts";
import { once } from "@loft/database/once";
import { FoundServers } from "./FoundServers.ts";
import { makeMcpKeeper } from "./keeper.ts";

export const mcpRpcs = RpcServer.layerHandlersHttp(
  McpRpcs,
  Effect.gen(function* () {
    const keeper = yield* makeMcpKeeper();
    const found = yield* FoundServers;
    // Of the request that opened the connection.
    const origin = Effect.provideService(addressNow, Site, yield* Site);
    return McpRpcs.of({
      "mcp.list": () => keeper.list,
      "mcp.try": (server) => Effect.flatMap(origin, (from) => keeper.try(server, from)),
      "mcp.create": ({ newId, ...server }) => once(newId, keeper.madeAs, keeper.create(server, newId)),
      "mcp.save": ({ name, ...server }) => keeper.save(name, server),
      "mcp.remove": ({ name }) => keeper.remove(name),
      "mcp.found": ({ projectId }) => found.of(projectId),
      "mcp.answerFound": (said) => found.answer(said),
      "mcp.status": ({ name }) => keeper.status(name),
    });
  }),
);

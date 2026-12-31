import { ThreadId } from "@loft/domain/Thread";
import { ZoneId } from "@loft/domain/Zone";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { McpRegistryTest } from "../src/mcp/McpRegistryTest.ts";
import { SentCallsTest } from "../src/mcp/SentCallsTest.ts";
import { McpGround, mcpStoresContract } from "./support/contracts/mcpStores.ts";

mcpStoresContract(
  Layer.mergeAll(
    McpRegistryTest,
    SentCallsTest,
    Layer.succeed(McpGround, {
      zone: Effect.sync(() => ZoneId.make(crypto.randomUUID())),
      thread: Effect.sync(() => ThreadId.make(crypto.randomUUID())),
    }),
  ),
);

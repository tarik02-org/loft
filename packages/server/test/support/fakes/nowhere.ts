import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Places } from "../../../src/agent/Places.ts";
import { Catalog } from "../../../src/catalog/Catalog.ts";
import { Folders } from "../../../src/folders/Folders.ts";
import { Machines } from "../../../src/machines/Machines.ts";
import { McpInside } from "../../../src/mcp/McpInside.ts";
import { ThreadServerStoreTest } from "../../../src/mcp/ThreadServerStoreTest.ts";
import { Terminals } from "../../../src/terminals/Terminals.ts";

/** For MCP servers that are all at addresses: nobody has an environment. */
export const nowhere = Layer.mergeAll(
  Layer.mock(Catalog, { environments: Effect.succeed([]) }),
  Layer.mock(Machines, {}),
  Layer.mock(Folders, {}),
  Layer.mock(Places, {}),
  Layer.mock(Terminals, {}),
  ThreadServerStoreTest,
  Layer.mock(McpInside, { program: () => () => Effect.die(new Error("Nothing runs here")) }),
);

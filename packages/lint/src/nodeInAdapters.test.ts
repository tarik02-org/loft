import { nodeInAdapters } from "./nodeInAdapters.ts";
import { holds } from "./testing/holds.ts";

holds("node-in-adapters", nodeInAdapters, {
  taken: [
    ["packages/server/src/adapters/keys.ts", 'import { sign } from "node:crypto";'],
    ["packages/server/src/scripts/NodeSyntax.ts", 'import { Script } from "node:vm";'],
    ["packages/server/src/a.ts", 'import type { Server } from "node:http";'],
  ],
  refused: [
    ["packages/server/src/a.ts", 'import { createServer } from "node:http";'],
    ["packages/server/test/a.test.ts", 'import { Script } from "node:vm";'],
    ["packages/server/src/a.ts", 'import type { KeyObject } from "node:crypto";'],
    // Effect has these, so an adapter needs none of them either.
    ["packages/server/src/adapters/files.ts", 'import { readFile } from "node:fs/promises";'],
    ["packages/server/src/scripts/NodeSyntax.ts", 'import { join } from "path";'],
    ["packages/ci/src/a.ts", 'import type { ChildProcess } from "node:child_process";'],
  ],
});

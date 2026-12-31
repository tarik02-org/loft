import { layers } from "./layers.ts";
import { holds } from "./testing/holds.ts";

holds("layers", layers, {
  taken: [
    ["packages/server/src/threads/a.ts", 'import { b } from "../projects/b.ts";'],
    ["packages/server/src/projects/a.ts", 'import type { B } from "../threads/b.ts";'],
    ["packages/server/src/projects/rpcs.ts", 'import { b } from "../threads/b.ts";'],
    ["packages/server/src/runtime.ts", 'import { b } from "./threads/b.ts";'],
    ["packages/server/src/threads/deep/a.ts", 'import { b } from "../b.ts";'],
    ["packages/web/src/components/thread/a.tsx", 'import { b } from "#/queries/b.ts";'],
    ["packages/web/src/main.tsx", 'import { b } from "#/components/b/c.tsx";'],
    ["packages/domain/src/a.ts", 'import { b } from "./b.ts";'],
  ],
  refused: [
    ["packages/server/src/projects/a.ts", 'import { b } from "../threads/b.ts";'],
    ["packages/server/src/projects/deep/a.ts", 'export * from "../../threads/b.ts";'],
    ["packages/server/src/nowhere/a.ts", "export const b = 1;"],
    ["packages/web/src/queries/a.ts", 'import { b } from "#/components/thread/b.tsx";'],
    ["packages/web/src/queries/a.ts", 'const b = import("#/components/thread/b.tsx");'],
    ["packages/client/src/connection/a.ts", 'import { b } from "#/drafts/b.ts";'],
    ["packages/web/src/a.ts", "export const b = 1;"],
    ["packages/web/src/components/a.tsx", "export const b = 1;"],
  ],
});

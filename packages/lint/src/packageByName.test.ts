import { packageByName } from "./packageByName.ts";
import { holds } from "./testing/holds.ts";

holds("package-by-name", packageByName, {
  taken: [
    ["packages/server/src/threads/a.ts", 'import { b } from "../../test/b.ts";'],
    ["packages/server/src/threads/a.ts", 'import { b } from "@loft/domain/Thread";'],
    ["packages/plugin-build/src/a.ts", 'import b from "../../plugin/package.json" with { type: "json" };'],
    ["vite.config.ts", 'import { b } from "./packages/web/build/b.ts";'],
  ],
  refused: [
    ["packages/server/src/a.ts", 'import { b } from "../../domain/src/Thread.ts";'],
    ["packages/server/test/a.test.ts", 'export * from "../../../plugins/chat/src/index.ts";'],
    ["plugins/chat/src/server/a.ts", 'import type { B } from "../../../coding/src/b.ts";'],
    ["plugins/chat/src/server/a.ts", 'const b = import("../../../coding/src/b.ts");'],
  ],
});

import { migrationByItself } from "./migrationByItself.ts";
import { holds } from "./testing/holds.ts";

holds("migration-by-itself", migrationByItself, {
  taken: [
    ["packages/server/src/database/migrations/0002_A.ts", 'import * as Effect from "effect/Effect";'],
    ["packages/server/src/database/migrations/0002_A.ts", 'import { b } from "./0002/b.ts";'],
    ["plugins/chat/src/server/migrations.ts", 'import type { Migrations } from "@loft/plugin/server/Tables";'],
    ["plugins/chat/src/server/a.ts", 'import * as Store from "@loft/database/Store";'],
  ],
  refused: [
    ["packages/server/src/database/migrations/0002_A.ts", 'import { b } from "../Database.ts";'],
    ["packages/server/src/database/migrations/0002_A.ts", 'import { b } from "@loft/domain/Thread";'],
    ["plugins/chat/src/server/migrations.ts", 'import { topics } from "../topics.ts";'],
  ],
});

// @module-tag database
import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { StartedRuns } from "../src/server/StartedRuns.ts";
import { StartedRunsLive } from "../src/server/StartedRunsLive.ts";
import { StartedRunsTest } from "../src/server/StartedRunsTest.ts";
import { CodingTables } from "./codingTables.ts";

for (const [name, Store] of [
  ["memory", StartedRunsTest],
  ["the database", StartedRunsLive],
] as const) {
  layer(Store.pipe(Layer.provideMerge(CodingTables)))(`runs that threads started, in ${name}`, (it) => {
    it.effect("are known by thread, host, repository and number", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const store = yield* StartedRuns;
        const projectId = ProjectId.make(crypto.randomUUID());
        const threadId = ThreadId.make(crypto.randomUUID());
        yield* sql`INSERT INTO projects (id) VALUES (${projectId})`;
        yield* sql`INSERT INTO threads (id, project_id) VALUES (${threadId}, ${projectId})`;
        const one = { threadId, address: "https://forge.example", repository: "Acme/App", run: 30_000_000_000 };
        yield* store.add(one);
        yield* store.add(one);
        expect(yield* store.has({ ...one, repository: "acme/app" })).toBe(true);
        for (const other of [
          { threadId: ThreadId.make(crypto.randomUUID()) },
          { address: "https://other.example" },
          { repository: "acme/sea" },
          { run: 1 },
        ]) {
          expect(yield* store.has({ ...one, ...other })).toBe(false);
        }
      }),
    );
  });
}

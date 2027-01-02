import { uuid } from "@loft/database/Store";
import { query } from "@loft/database/statements";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { StartedRuns } from "./StartedRuns.ts";
import type { StartedRun } from "./StartedRuns.ts";

export const makeStartedRuns = Effect.fn("makeStartedRuns")(function* () {
  const sql = yield* SqlClient.SqlClient;

  const add = Effect.fn("StartedRuns.add")(function* ({ threadId, address, repository, run }: StartedRun) {
    yield* query(sql`
      INSERT INTO plugin_coding.started_runs (thread_id, address, repository, run)
      VALUES (${uuid(threadId)}, ${address}, lower(${repository}), ${run}) ON CONFLICT DO NOTHING
    `);
  });

  const has = Effect.fn("StartedRuns.has")(function* ({ threadId, address, repository, run }: StartedRun) {
    const found = yield* query(sql`
      SELECT 1 FROM plugin_coding.started_runs
      WHERE thread_id = ${uuid(threadId)} AND address = ${address} AND repository = lower(${repository}) AND run = ${run}
    `);
    return found.length > 0;
  });

  return StartedRuns.of({ add, has });
});

export const StartedRunsLive = Layer.effect(StartedRuns, makeStartedRuns());

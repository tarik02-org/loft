import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as SqlClient from "effect/sql/SqlClient";

import { Stopping } from "../site/Stopping.ts";

/** Shorter than what asks waits, so that it hears an answer. */
const PATIENCE = Duration.seconds(3);

/** Whether Loft can work, for what restarts it or sends people to it. Everybody may ask, so that is all it says. */
export const healthRoute = HttpRouter.add(
  "GET",
  "/api/health",
  Effect.gen(function* () {
    const { isStopping, isReplaced } = yield* Stopping;
    const sql = yield* SqlClient.SqlClient;
    // Not `query`: that tries again, and here a failure is the answer.
    const isReady = yield* Effect.isSuccess(Effect.timeout(sql`SELECT 1`, PATIENCE));
    // Whoever asks is told of the address, and not of this server: another one goes on there.
    const isLeaving = isStopping() && !isReplaced();
    const status = isLeaving ? "stopping" : isReady ? "ready" : "unavailable";
    return HttpServerResponse.jsonUnsafe(
      { status },
      { status: status === "ready" ? 200 : 503, headers: { "cache-control": "no-store" } },
    );
  }),
);

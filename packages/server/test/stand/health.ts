/* oxlint-disable loft/tests-wait -- No test: it lets real servers work in real time, and what takes too long is what it looks for. */
import Undici from "@effect/platform-node/Undici";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

import type { Place } from "./links.ts";

/** Whether a server answers soon that it is well. */
export const isServerWell = ({ host, port }: Place, patience: Duration.Input) =>
  Effect.tryPromise((signal) =>
    Undici.request(`http://${host}:${port}/api/health`, { signal, reset: true }).then(({ statusCode, body }) =>
      // Else its connection stays.
      body.dump().then(() => statusCode === 200),
    ),
  ).pipe(
    Effect.timeout(patience),
    Effect.orElseSucceed(() => false),
  );

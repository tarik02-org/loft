import type { AppReport } from "@loft/domain/Diagnostics";
import * as Cause from "effect/Cause";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";

import { here } from "#/connection/place.ts";
import { connected, loft, loftFor } from "#/connection/rpc.ts";
import { outbox } from "#/telemetry/outbox.ts";

const EVERY = Duration.seconds(5);
const PATIENCE = Duration.seconds(20);

/**
 * Sends one report. Nothing here is ever logged: a report that fails would be in the next one, which fails too. One that
 * the server does not understand is given up, as it never will.
 */
const send = (report: AppReport, client: typeof loft) =>
  client["diagnostics.report"](report).pipe(
    Effect.timeout(PATIENCE),
    Effect.map(({ spans }) => {
      outbox.want(spans);
    }),
    Effect.catchTags({
      TooManyReports: ({ seconds }) =>
        Effect.andThen(
          Effect.sync(() => {
            outbox.putBack(report);
          }),
          Effect.sleep(Duration.seconds(seconds)),
        ),
      RpcClientError: () =>
        Effect.sync(() => {
          outbox.putBack(report);
        }),
      TimeoutError: () => Effect.void,
    }),
    // Even defects sending a report must not feed back into telemetry or stop the reporting loop.
    Effect.catchCauseIf(
      (cause) => !Cause.hasInterrupts(cause),
      () => Effect.void,
    ),
  );

const rounds = Effect.gen(function* () {
  for (;;) {
    yield* Effect.sleep(EVERY);
    yield* connected.await;
    const report = outbox.take();
    if (report !== undefined) {
      yield* send(report, loft);
    }
  }
});

const sendLast = Effect.suspend(() => {
  const report = outbox.take();
  return report === undefined ? Effect.void : send(report, loftFor(report));
});

/** Tells the server of the app for as long as this runs, and at once when it may be about to end. */
export const sendTelemetry: Effect.Effect<void> = Effect.gen(function* () {
  const run = yield* FiberSet.makeRuntime();
  const { onLeaving } = yield* here;
  yield* Effect.acquireRelease(
    Effect.sync(() =>
      onLeaving(() => {
        run(sendLast);
      }),
    ),
    (stop) => Effect.sync(stop),
  );
  return yield* rounds;
}).pipe(Effect.scoped);

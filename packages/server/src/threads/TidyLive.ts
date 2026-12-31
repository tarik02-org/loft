import { passingOver, throughOutages } from "@loft/database/statements";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";

import { Credentials } from "../credentials/Credentials.ts";
import { EngineSessions } from "../engines/EngineSessions.ts";
import { Attachments } from "../files/Attachments.ts";
import { History } from "../history/History.ts";
import { cleanOldThreads } from "./cleanOldThreads.ts";
import { OldThreadStoreLive } from "./OldThreadStoreLive.ts";

/** Forgets what no thread has any more: at the start, as a stop may have come in between, and every hour. */
const tidy = Effect.gen(function* () {
  const attachments = yield* Attachments;
  const { collect } = yield* History;
  const { forgetGone } = yield* EngineSessions;
  const { forgetPrevious } = yield* Credentials;
  const history = cleanOldThreads.pipe(
    passingOver("Old threads were not cleaned up"),
    Effect.andThen(collect),
    Effect.andThen(forgetGone),
  );
  // Each by itself: files may take long.
  yield* Effect.forEach([history, attachments.tidy, forgetPrevious], (work) =>
    throughOutages(work).pipe(
      Effect.catchDefect((defect) => Effect.logError("What nobody needs was not forgotten", { defect })),
      Effect.repeat(Schedule.spaced(Duration.hours(1))),
      Effect.forkScoped,
    ),
  );
});

export const TidyLive = Layer.effectDiscard(tidy).pipe(Layer.provide(OldThreadStoreLive));

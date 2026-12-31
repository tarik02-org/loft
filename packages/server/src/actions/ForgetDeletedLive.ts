import { throughOutages } from "@loft/database/statements";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";

import { Projects } from "../projects/Projects.ts";
import { removeForGood } from "./deleteProject.ts";

/** Forgets the projects whose time to be restored is over. */
export const forgetDeleted = Effect.gen(function* () {
  const projects = yield* Projects;
  yield* Effect.forEach(yield* projects.overdue, removeForGood, { discard: true });
});

/** At the start, and every hour. */
export const ForgetDeletedLive = Layer.effectDiscard(
  throughOutages(forgetDeleted).pipe(
    Effect.catchDefect((defect) => Effect.logError("What was deleted long ago was not forgotten", { defect })),
    Effect.repeat(Schedule.spaced(Duration.hours(1))),
    Effect.forkScoped,
  ),
);

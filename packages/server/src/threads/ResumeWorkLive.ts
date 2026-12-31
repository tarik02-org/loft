import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Resumes } from "./Resumes.ts";
import { ThreadWakes } from "./ThreadWakes.ts";

/** Has threads go on when their limit is reset. */
export const ResumeWorkLive = Layer.effectDiscard(
  Effect.gen(function* () {
    const { work } = yield* Resumes;
    const { wake } = yield* ThreadWakes;
    yield* Effect.forkScoped(work(wake));
  }),
);

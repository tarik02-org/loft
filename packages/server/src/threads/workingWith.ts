import { NOTHING_KNOWN, priceAt, speedFor } from "@loft/domain/Model";
import { workFor } from "@loft/domain/howModelsWork";
import { compactsAt } from "@loft/domain/Profile";
import type * as Thread from "@loft/domain/Thread";
import type { SessionSettings } from "@loft/engine/Engine";
import * as Effect from "effect/Effect";

import { engineOf } from "../engines/engineOf.ts";
import { Engines } from "../engines/Engines.ts";
import { Projects } from "../projects/Projects.ts";
import { Threads } from "./Threads.ts";

/**
 * What a thread's next message is answered with: its model, as far as that is known, what a person or its profile has
 * chosen, and otherwise what settings say now. No limit of them is passed here, whoever has chosen.
 */
export const workingWith = Effect.fn("workingWith")(function* ({
  effort: chosenEffort,
  context: chosenContext,
  cache: chosenCache,
  ...thread
}: Pick<Thread.Thread, "id" | "model" | "engine" | "effort" | "speed" | "context" | "cache" | "parent" | "projectId">) {
  const { id, model } = thread;
  const engines = yield* Engines;
  const running = yield* engineOf(thread);
  const models = yield* engines.models;
  const found = models.find((one) => one.id === model && one.engine === running);
  const facts = found?.facts ?? NOTHING_KNOWN;
  const { window, longestInput, longestAnswer } = facts;
  const speed = speedFor(found, thread.speed);
  const price = priceAt(facts, speed);
  const setup = yield* (yield* Threads).setup(id);
  const { settings: said } = yield* Effect.orDie((yield* Projects).equipped(thread.projectId));
  const chosen = { effort: chosenEffort, context: chosenContext, cache: chosenCache };
  const work = found && workFor(said, found, running, chosen, thread.parent !== null);
  const settings: Omit<SessionSettings, "instructions"> = {
    model: { id: model, window, longestInput, longestAnswer, price },
    ...(speed === "normal" ? {} : { speed }),
    effort: work?.effort ?? chosenEffort,
    compactAt: compactsAt(setup?.compactAt ?? null, facts, {
      context: work?.context ?? null,
      limit: work?.limits.context?.value,
    }),
    maxSteps: setup?.maxSteps ?? null,
    ...(typeof work?.cache === "number" ? { cache: work.cache } : {}),
    // What a profile leaves out is as usual.
    options: { ...work?.options, ...setup?.options },
  };
  return {
    settings,
    setup,
    engine: running === undefined ? undefined : (yield* engines.find(running))?.engine,
    /** What that was found in. */
    known: { settings: said, models },
  };
});

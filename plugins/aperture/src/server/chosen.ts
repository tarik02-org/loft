import type { ProjectId } from "@loft/domain/Project";
import { Projects } from "@loft/plugin/server/Projects";
import * as Effect from "effect/Effect";

import { SCALE, SIZE, SLEEPS, sleepsIn, tabSizeIn } from "../browserSettings.ts";

/** What is set for the browsers of a project. */
export const makeChosen = Effect.fn("makeChosen")(function* () {
  const { option } = yield* Projects;

  return {
    /** How tabs begin that agents open; nothing where they are as Aperture has them. */
    tabSize: (id: ProjectId) =>
      Effect.map(Effect.all([option(id, SIZE), option(id, SCALE)]), ([size, scale]) => tabSizeIn(size, scale)),
    sleepsAfter: (id: ProjectId) => Effect.map(option(id, SLEEPS), sleepsIn),
  };
});

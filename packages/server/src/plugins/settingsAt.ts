import type { ProjectId } from "@loft/domain/Project";
import { layersOf, resolve } from "@loft/domain/Settings";
import * as Effect from "effect/Effect";

import { Catalog } from "../catalog/Catalog.ts";
import { Projects } from "../projects/Projects.ts";

/** What settings say for the threads of a project, or of one that is still to begin at the top. */
export const makeSettingsAt = Effect.gen(function* () {
  const catalog = yield* Catalog;
  const projects = yield* Projects;
  return Effect.fnUntraced(function* (id: ProjectId | null) {
    return id === null
      ? resolve(layersOf(yield* catalog.settings, undefined, []))
      : (yield* projects.equipped(id)).settings;
  });
});

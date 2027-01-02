import type { ProjectId } from "@loft/domain/Project";
import { everywhere } from "@loft/domain/Settings";
import * as Effect from "effect/Effect";

import { Catalog } from "../catalog/Catalog.ts";
import { Projects } from "../projects/Projects.ts";

/** What settings say for the threads of a project, or of one that is still to begin at the top. */
export const makeSettingsAt = Effect.fn("makeSettingsAt")(function* () {
  const catalog = yield* Catalog;
  const projects = yield* Projects;
  return Effect.fnUntraced(function* (id: ProjectId | null) {
    return id === null ? everywhere(yield* catalog.defaults) : (yield* projects.equipped(id)).settings;
  });
});

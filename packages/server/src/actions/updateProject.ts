import type * as Project from "@loft/domain/Project";
import * as Effect from "effect/Effect";

import { Requests } from "../access/Requests.ts";
import { Projects } from "../projects/Projects.ts";

/** Changes a project as a person says. Once they are done with it, nobody asks them there what no agent waits for. */
export const updateProject = Effect.fn("updateProject")(function* (
  id: Project.ProjectId,
  change: Project.UpdateProject,
) {
  const project = yield* (yield* Projects).update(id, change);
  if (change.settled === true) {
    yield* (yield* Requests).settle;
  }
  return project;
});

import { ProjectCommandRpcs } from "@loft/domain/ProjectCommandRpcs";
import * as Effect from "effect/Effect";

import { CommandFiles } from "./CommandFiles.ts";

export const projectCommandRpcs = ProjectCommandRpcs.toLayer(
  Effect.gen(function* () {
    const files = yield* CommandFiles;
    return ProjectCommandRpcs.of({ "projectCommands.list": ({ projectId }) => files.of(projectId) });
  }),
);

import type { NotFound } from "@loft/domain/error";
import type { ProjectId } from "@loft/domain/Project";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { OfferedFile } from "../skills/Skills.ts";

/** Files of skills that are among those of a project, which has no copies of them. `skills`, which is above, says which. */
export class SkillFiles extends Context.Service<
  SkillFiles,
  {
    readonly offeredFiles: (id: ProjectId) => Effect.Effect<ReadonlyArray<OfferedFile>, NotFound>;
  }
>()("@loft/server/files/SkillFiles") {}

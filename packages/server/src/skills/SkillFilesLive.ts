import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { SkillFiles } from "../files/SkillFiles.ts";
import { Skills } from "./Skills.ts";
import type { ProjectId } from "@loft/domain/Project";

export const SkillFilesLive = Layer.effect(
  SkillFiles,
  // Threads of a project share its files, so those of what only one of them has are there too.
  Effect.map(Skills, ({ offeredFiles }) => {
    const offeredFilesInFiles = Effect.fn("SkillFiles.offeredFiles")((id: ProjectId) => offeredFiles(id, "any"));

    return SkillFiles.of({ offeredFiles: offeredFilesInFiles });
  }),
);

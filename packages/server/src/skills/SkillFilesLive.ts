import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { SkillFiles } from "../files/SkillFiles.ts";
import { Skills } from "./Skills.ts";

export const SkillFilesLive = Layer.effect(
  SkillFiles,
  // Threads of a project share its files, so those of what only one of them has are there too.
  Effect.map(Skills, ({ offeredFiles }) => SkillFiles.of({ offeredFiles: (id) => offeredFiles(id, "any") })),
);

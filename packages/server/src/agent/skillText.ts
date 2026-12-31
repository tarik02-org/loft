import { MANIFEST, skillFolderOf } from "@loft/domain/Skill";
import { SKILLS } from "@loft/domain/WorkspaceFile";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Effect from "effect/Effect";

import type { OfferedFile } from "../skills/Skills.ts";

/** Of the instructions of a skill, which are usually a tenth of it. */
const LONGEST = 100_000;

/** The instructions of a skill, for an agent to follow; nothing if the skill is not among these files. */
export const skillText = Effect.fnUntraced(function* (
  /** As a link has it. */
  id: string,
  files: ReadonlyArray<OfferedFile>,
  longest = LONGEST,
) {
  const name = skillFolderOf(id);
  const folder = `${SKILLS}/${name}`;
  const content = yield* files.find(({ path }) => path === `${folder}/${MANIFEST}`)?.read ?? Effect.undefined;
  if (content === undefined) {
    return undefined;
  }
  const text = new TextDecoder().decode(content);
  return [
    `# Skill: ${name}`,
    `Follow these instructions. Its files are in ${folder} of \`workspace\`, where the paths in it start.`,
    text.length > longest
      ? `${Excerpt.clip(text, longest)}\n\n[Cut here: \`read\` the rest in ${folder}/${MANIFEST}]`
      : text,
  ].join("\n\n");
});

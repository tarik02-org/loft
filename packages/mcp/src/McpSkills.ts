import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { McpError } from "./McpError.ts";
import { cleanLine } from "./untrusted.ts";

const Frontmatter = Schema.StructWithRest(Schema.Struct({ name: Schema.String, description: Schema.String }), [
  Schema.Record(Schema.String, Schema.Json),
]);
export const decodeFrontmatter = Schema.decodeUnknownSync(Frontmatter);

/**
 * A skill as the server lists it. It is JSON: whoever approves a skill stores this, and reading with it fails once the
 * server serves other files than those.
 */
export const McpSkill = Schema.Struct({
  /** Of its `SKILL.md`. */
  uri: Schema.String,
  name: Schema.String,
  description: Schema.String,
  frontmatter: Frontmatter,
  /** None when the server makes them up as they are read, so that nothing can be checked. */
  files: Schema.NullOr(Schema.Array(Schema.Struct({ uri: Schema.String, digest: Schema.String, size: Schema.Finite }))),
});
export type McpSkill = typeof McpSkill.Type;

interface McpSkillFile {
  readonly uri: string;
  readonly mimeType: string | null;
  readonly bytes: Uint8Array;
  /** Of `SKILL.md`: the text after the frontmatter. */
  readonly body: string | null;
}

/** A file is not the one that was listed. Do not use it; for `SKILL.md`, nor the skill. */
export class McpSkillRejected extends Schema.TaggedError<McpSkillRejected>()("McpSkillRejected", {
  uri: Schema.String,
  reason: Schema.Literals(["Unlisted", "Size", "Digest", "Frontmatter"]),
}) {
  override get message(): string {
    return `The file ${cleanLine(this.uri)} of a skill is not the one the MCP server listed`;
  }
}

export interface McpSkills {
  /** Empty if the server has none. Those that break the rules of skills are only named. */
  readonly list: Effect.Effect<
    { readonly skills: ReadonlyArray<McpSkill>; readonly leftOut: ReadonlyArray<string> },
    McpError
  >;
  /** A file by its address, or by its path from the folder of the skill; `SKILL.md` if none is named. */
  readonly read: (skill: McpSkill, file?: string) => Effect.Effect<McpSkillFile, McpError | McpSkillRejected>;
}

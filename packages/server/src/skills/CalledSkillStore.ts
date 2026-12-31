import type { Stored } from "@loft/database/Store";
import { McpServerName } from "@loft/domain/McpServer";
import { ProjectId } from "@loft/domain/Project";
import { SkillFile, SkillName, SkillVersion } from "@loft/domain/Skill";
import * as Context from "effect/Context";
import * as Schema from "effect/Schema";

import type { WholeVersion } from "./SkillStore.ts";

/** A skill of an MCP server, as it was when a person called it. */
export const StoredCalledSkill = Schema.Struct({
  projectId: ProjectId,
  server: McpServerName,
  name: SkillName,
  version: SkillVersion,
  calledAt: Schema.Finite,
});
export type StoredCalledSkill = typeof StoredCalledSkill.Type;

export const StoredCalledFile = Schema.Struct({
  ...SkillFile.fields,
  projectId: ProjectId,
  server: McpServerName,
  name: SkillName,
});
export type StoredCalledFile = typeof StoredCalledFile.Type;

/** One with what is in its files. */
export interface ReadSkill {
  readonly server: McpServerName;
  readonly name: SkillName;
  readonly version: WholeVersion;
}

/** The tables `called_skills` and `called_skill_files`: a project has one version of each skill that was called there. */
export class CalledSkillStore extends Context.Service<
  CalledSkillStore,
  {
    /** Every row, but not what is in the files. */
    readonly all: Stored<{
      readonly skills: ReadonlyArray<StoredCalledSkill>;
      readonly files: ReadonlyArray<StoredCalledFile>;
    }>;
    /** Without broken ones, as all agents of a project have these. */
    readonly ofProject: (id: ProjectId) => Stored<ReadonlyArray<StoredCalledSkill>>;
    readonly files: (id: ProjectId) => Stored<ReadonlyArray<StoredCalledFile>>;
    /** What is in a file; nothing if it is gone. */
    readonly content: (
      file: Pick<StoredCalledFile, "projectId" | "server" | "name" | "path">,
    ) => Stored<Uint8Array | undefined>;
    /** In the place of what the project had of it. */
    readonly put: (id: ProjectId, skill: ReadSkill) => Stored<void>;
  }
>()("@loft/server/skills/CalledSkillStore") {}

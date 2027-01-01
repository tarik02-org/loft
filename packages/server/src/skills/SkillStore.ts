import type { EntityScope } from "@loft/domain/EntityScope";
import type { NotFound } from "@loft/domain/error";
import type { PluginId } from "@loft/domain/Plugin";
import * as Skill from "@loft/domain/Skill";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlError from "effect/sql/SqlError";

import type { CredentialUser } from "../catalog/CredentialUser.ts";
import type { Content, KeptFile } from "./folders.ts";

/** A file of a skill, of the version in use or of the one that waits. What is in it is read by its digest. */
export const StoredFile = Schema.Struct({
  ...Skill.SkillFile.fields,
  skill: Skill.SkillName,
  isNewer: Schema.Boolean,
});
export type StoredFile = typeof StoredFile.Type;

/** A version with what is in its files. */
export interface WholeVersion extends Skill.SkillVersion {
  readonly files: ReadonlyArray<KeptFile>;
}

type Names = ReadonlyArray<Skill.SkillName>;

/** The tables `skills` and `skill_files`. A skill has the version in use, and beside it one that waits, or none. */
export class SkillStore extends Context.Service<
  SkillStore,
  {
    /** Every row, but not what is in the files. */
    readonly all: Effect.Effect<
      { readonly skills: ReadonlyArray<Skill.Skill>; readonly files: ReadonlyArray<StoredFile> },
      SqlError.SqlError
    >;
    /** Without broken ones. */
    readonly list: Effect.Effect<ReadonlyArray<Skill.Skill>, SqlError.SqlError>;
    /** Those that are looked for with a credential, also broken ones. */
    readonly credentialUsers: Effect.Effect<ReadonlyArray<Omit<CredentialUser, "zones">>, SqlError.SqlError>;
    readonly get: (name: Skill.SkillName) => Effect.Effect<Skill.Skill | undefined, SqlError.SqlError>;
    /** The same, for who decides something by it: nobody else changes it until the transaction ends. */
    readonly locked: (name: Skill.SkillName) => Effect.Effect<Skill.Skill | undefined, SqlError.SqlError>;
    readonly files: (names: Names) => Effect.Effect<ReadonlyArray<StoredFile>, SqlError.SqlError>;
    /** What is in a file; nothing if no skill has it any more. */
    readonly content: (digest: string) => Effect.Effect<Uint8Array | undefined, SqlError.SqlError>;
    /** All files of the version in use. */
    readonly contents: (name: Skill.SkillName) => Effect.Effect<ReadonlyArray<Content>, SqlError.SqlError>;

    readonly setScope: (name: Skill.SkillName, scope: EntityScope) => Effect.Effect<void, SqlError.SqlError | NotFound>;
    readonly add: (
      name: Skill.SkillName,
      source: Skill.SkillSource,
      version: WholeVersion,
      newId?: string,
    ) => Effect.Effect<void, SqlError.SqlError>;
    /** Whether a request with this ID made any. */
    readonly hasMadeAs: (newId: string) => Effect.Effect<boolean, SqlError.SqlError>;
    /**
     * One that comes with Loft, or with a plugin, as this version of it has it. A person's own of that name stays
     * instead.
     */
    readonly bring: (
      name: Skill.SkillName,
      version: WholeVersion,
      plugin?: PluginId,
    ) => Effect.Effect<void, SqlError.SqlError>;
    /** Another version in use, as somebody changed it here. */
    readonly change: (name: Skill.SkillName, version: WholeVersion) => Effect.Effect<void, SqlError.SqlError>;
    /** The same files, but known by another commit. None waits then. */
    readonly confirm: (name: Skill.SkillName, version: Skill.SkillVersion) => Effect.Effect<void, SqlError.SqlError>;
    /** The one that waits from now on, or none. */
    readonly setNewer: (
      name: Skill.SkillName,
      version: WholeVersion | undefined,
    ) => Effect.Effect<void, SqlError.SqlError>;
    /** The one that waits is in use from now on. */
    readonly take: (name: Skill.SkillName) => Effect.Effect<void, SqlError.SqlError>;
    /** That newer ones were looked for just now, and what was wrong with that. */
    readonly noteChecked: (names: Names, problem: string | null) => Effect.Effect<void, SqlError.SqlError>;
    readonly remove: (name: Skill.SkillName) => Effect.Effect<void, SqlError.SqlError>;
  }
>()("@loft/server/skills/SkillStore") {}

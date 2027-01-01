import type { EntityScope } from "@loft/domain/EntityScope";
import type { PluginId } from "@loft/domain/Plugin";
import type { McpServerName } from "@loft/domain/McpServer";
import type { NotFound, Rejected } from "@loft/domain/error";
import type * as Skill from "@loft/domain/Skill";
import type * as Project from "@loft/domain/Project";
import { SKILLS } from "@loft/domain/WorkspaceFile";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import type { CredentialUser } from "../catalog/CredentialUser.ts";
import type { Whose } from "../projects/Projects.ts";

/** All skills an agent has, one in a line, to search in. No skill can have this name. */
export const SKILLS_INDEX = `${SKILLS}/index.txt`;

/** What agents are told of a skill before they read it. */
export interface OfferedSkill {
  /** What its folder is called: one of an MCP server has that before its name. */
  readonly name: string;
  readonly description: string;
}

/** A file as a project has it. */
export interface OfferedFile {
  /** Among the project's files. */
  readonly path: string;
  readonly size: number;
  readonly isExecutable: boolean;
  readonly modifiedAt: number;
  /** Nothing if it was removed meanwhile. */
  readonly read: Effect.Effect<Uint8Array | undefined>;
}

/** Imported instructions stay as reviewed unless the owner opts into automatic updates. */
export class Skills extends Context.Service<
  Skills,
  {
    readonly list: Effect.Effect<ReadonlyArray<Skill.Skill>>;
    /** Those that are looked for with a credential, also broken ones. */
    readonly credentialUsers: Effect.Effect<ReadonlyArray<Omit<CredentialUser, "zones">>>;
    readonly setScope: (name: Skill.SkillName, scope: EntityScope) => Effect.Effect<void, NotFound | Rejected>;
    readonly files: (name: Skill.SkillName) => Effect.Effect<Skill.SkillFiles, NotFound>;
    /** What a file has in it, by its digest: of a skill, or of what was found and is still offered. */
    readonly content: (digest: string, offer?: Skill.OfferId) => Effect.Effect<Uint8Array, NotFound>;
    readonly servers: Effect.Effect<ReadonlyArray<McpServerName>>;
    readonly refs: (repository: Skill.RepositoryAddress) => Effect.Effect<Skill.RepositoryRefs, Rejected>;
    readonly folders: (
      repository: Omit<Skill.RepositoryPlace, "_tag" | "folder">,
    ) => Effect.Effect<Skill.RepositoryFolders, Rejected>;
    readonly look: (place: Skill.SkillPlace) => Effect.Effect<Skill.SkillOffer, Rejected>;
    /** What is in a zip archive. */
    readonly unpack: (archive: Uint8Array) => Effect.Effect<Skill.SkillOffer, Rejected>;
    /** Whether a request with this ID made any. */
    readonly hasMadeAs: (newId: string) => Effect.Effect<boolean>;
    /** Adds, updates and removes what a person chose of a place, all or nothing. */
    readonly choose: (input: Skill.ChooseSkills, newId?: string) => Effect.Effect<void, Rejected>;
    /** Has one that comes with a plugin there for as long as that runs. A person's own of that name stays instead. */
    readonly bring: (plugin: PluginId, skill: Skill.WriteSkill) => Effect.Effect<void, never, Scope.Scope>;
    readonly write: (input: Skill.WriteSkill, newId?: string) => Effect.Effect<void, Rejected>;
    readonly edit: (name: Skill.SkillName, input: Skill.EditSkill) => Effect.Effect<void, NotFound | Rejected>;
    /** Looks for newer versions of it and of the others from the same source. */
    readonly check: (name: Skill.SkillName) => Effect.Effect<void, NotFound>;
    readonly checkAll: Effect.Effect<void>;
    readonly takeNewer: (before: Skill.Skill) => Effect.Effect<void, Rejected>;
    /** The same for all that nobody asked about for a day. */
    readonly checkDue: Effect.Effect<void>;
    /**
     * What settings say of it is forgotten too, so that another one with its name begins anew. One that comes with Loft
     * cannot be removed.
     */
    readonly remove: (names: ReadonlyArray<Skill.SkillName>) => Effect.Effect<void, Rejected>;
    /** Those that a project has now, or one of its threads, with those of its MCP servers that a person called there. */
    readonly offered: (id: Project.ProjectId, whose?: Whose) => Effect.Effect<ReadonlyArray<OfferedSkill>, NotFound>;
    /** Their files, and `SKILLS_INDEX` with a line for each of them. */
    readonly offeredFiles: (
      id: Project.ProjectId,
      whose?: Whose,
    ) => Effect.Effect<ReadonlyArray<OfferedFile>, NotFound>;
  }
>()("@loft/server/skills/Skills") {}

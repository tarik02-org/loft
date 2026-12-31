import * as Schema from "effect/Schema";

import { EnvironmentId } from "./Environment.ts";

export const FolderId = Schema.String.pipe(Schema.brand("FolderId"));
export type FolderId = typeof FolderId.Type;

/**
 * A folder of an environment that a project works in: `docs/internals/projects.md`. A person or an agent has said so.
 */
export const ProjectFolder = Schema.Struct({
  id: FolderId,
  environmentId: EnvironmentId,
  /** As a full path. Of a checkout it is the top. */
  path: Schema.String,
  /** Whether it is a checkout of git. */
  isRepository: Schema.Boolean,
  /** Where a checkout is from, without a password; none for one that is only there. */
  remote: Schema.NullOr(Schema.String),
  /** Commands begin there. A project has one at most in each environment, and the only one is it. */
  isMain: Schema.Boolean,
});
export type ProjectFolder = typeof ProjectFolder.Type;

export const AddFolder = Schema.Struct({
  environmentId: EnvironmentId,
  /** Of a checkout, any folder in it. */
  path: Schema.NonEmptyString,
  isMain: Schema.optionalKey(Schema.Boolean),
});
export type AddFolder = typeof AddFolder.Type;

/** A folder of an environment that projects work in. */
export const KnownFolder = Schema.Struct({
  path: Schema.String,
  isRepository: Schema.Boolean,
  /** By their names, the one used last first. */
  projects: Schema.Array(Schema.String),
});
export type KnownFolder = typeof KnownFolder.Type;

/** What is in a folder of an environment, for who looks for one there. */
export const LookedInFolder = Schema.Struct({
  /** That of the environment's user. */
  home: Schema.String,
  /** The folder itself, as a full path. */
  path: Schema.String,
  /** The top of the checkout that it is in: that is what a project takes, whichever folder in it was named. */
  checkout: Schema.NullOr(Schema.String),
  /** Without what tools keep for themselves. Hidden ones are among them. */
  folders: Schema.Array(Schema.Struct({ name: Schema.String, isRepository: Schema.Boolean })),
  /** The names of all else there, files among them: no folder can be made by one. */
  others: Schema.Array(Schema.String),
  /** Whether there are more than were looked at. */
  isCut: Schema.Boolean,
  /** Why nothing can be seen in it, such as that it is not there. */
  problem: Schema.NullOr(Schema.String),
  /** Whether it is not there, and nothing on the way to it is a file, so that it can be made. */
  canBeMade: Schema.Boolean,
});
export type LookedInFolder = typeof LookedInFolder.Type;

/** Why a folder cannot be one of a project. */
export class FolderProblem extends Schema.TaggedError<FolderProblem>()("FolderProblem", { detail: Schema.String }) {
  override get message(): string {
    return this.detail;
  }
}

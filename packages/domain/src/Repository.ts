import * as Schema from "effect/Schema";

import { FolderId } from "./ProjectFolder.ts";

export { remotePlace, repositoryOf } from "./remote.ts";

/** That of the folder which the checkout is. */
export const RepositoryId = FolderId;
export type RepositoryId = FolderId;

/** What changes are counted from: the last commit, or where the branch left the main one. */
export const Since = Schema.Literals(["commit", "branch"]);
export type Since = typeof Since.Type;

/** Why a file is folded until somebody opens it: a program made it, others did, or `.gitattributes` wants no diff of it. */
export const Folds = Schema.Literals(["generated", "vendored", "noDiff"]);
export type Folds = typeof Folds.Type;

export const ChangedFile = Schema.Struct({
  path: Schema.String,
  /** What it was called. */
  from: Schema.NullOr(Schema.String),
  kind: Schema.Literals(["Added", "Modified", "Deleted", "Renamed", "Untracked", "Conflicted"]),
  /** Lines; none for what is not text, is very large, or was not counted. */
  added: Schema.NullOr(Schema.Int),
  removed: Schema.NullOr(Schema.Int),
  folds: Schema.optionalKey(Folds),
});
export type ChangedFile = typeof ChangedFile.Type;

export const Patch = Schema.Struct({
  /** As git writes it; empty when only the mode changed or the file is not text. */
  text: Schema.String,
  /** It is too long to be shown, and `text` is empty. */
  isTooLong: Schema.Boolean,
});
export type Patch = typeof Patch.Type;

/** What git answered instead. */
export class RepositoryProblem extends Schema.TaggedError<RepositoryProblem>()("RepositoryProblem", {
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}

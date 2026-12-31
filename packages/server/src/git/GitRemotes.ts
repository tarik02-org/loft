import type { CredentialRef } from "@loft/domain/Credential";
import type { UsedBy } from "@loft/domain/Secret";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

import type { CredentialUnfit, RepositoryFailed } from "./error.ts";
import type { Tree } from "./Tree.ts";

/** What to read, and as whom. */
export interface Remote {
  /** With `https`, `http` or `ssh`, also as `git@host:path`. */
  readonly url: string;
  /** A branch or a tag; without one, the branch the repository says is the main one. */
  readonly ref: string | null;
  readonly credential: CredentialRef | null;
  /** Who reads it, for the list of what a credential was used for. */
  readonly by: UsedBy;
}

export interface CommitTree extends Tree<RepositoryFailed> {
  readonly commit: string;
}

/** All branches and tags of a repository, by their short names. */
export interface Refs {
  /** The branch it says is the main one; nothing if it does not say. */
  readonly main: string | null;
  readonly branches: ReadonlyArray<string>;
  readonly tags: ReadonlyArray<string>;
}

/** Reads repositories elsewhere, with the credentials that were chosen for them and nobody's own keys or settings. */
export class GitRemotes extends Context.Service<
  GitRemotes,
  {
    readonly refs: (remote: Omit<Remote, "ref">) => Effect.Effect<Refs, RepositoryFailed | CredentialUnfit>;
    /** The commit there now, without fetching it. */
    readonly latest: (remote: Remote) => Effect.Effect<string, RepositoryFailed | CredentialUnfit>;
    /** What is in the repository now, for as long as the scope is open. */
    readonly tree: (remote: Remote) => Effect.Effect<CommitTree, RepositoryFailed | CredentialUnfit, Scope.Scope>;
  }
>()("@loft/server/git/GitRemotes") {}

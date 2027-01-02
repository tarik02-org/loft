import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

/**
 * The files `known_hosts` and `git_known_hosts` of the data folder, by which `ssh` knows hosts again. What one of several
 * servers was told, or has met, counts at all of them.
 */
export class KnownHostFiles extends Context.Service<
  KnownHostFiles,
  {
    /** Where that for environments is, as it is now. */
    readonly environments: Effect.Effect<string>;
    /** Has something added to that, which fails for a host that has another key there. */
    readonly add: <E>(adding: Effect.Effect<void, E>) => Effect.Effect<void, E>;
    /** One that `git` may add hosts to until the scope closes, if need be in this folder. */
    readonly forGit: (folder: string) => Effect.Effect<string, never, Scope.Scope>;
  }
>()("@loft/server/environments/KnownHostFiles") {}

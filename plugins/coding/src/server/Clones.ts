import type { EnvironmentId, EnvironmentUnavailable } from "@loft/domain/Environment";
import type { RepositoryRefs } from "@loft/domain/Skill";
import type { NotFound } from "@loft/domain/error";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Stream from "effect/Stream";

import type { Account } from "../contract/Forge.ts";
import type { BranchesOf, CloneProblem, CloneStep, Cloneables, KeysThere, NewClone } from "../Clone.ts";

/** Clones repositories into folders of environments, for a person who chooses a folder there. */
export class Clones extends Context.Service<
  Clones,
  {
    readonly cloneable: Effect.Effect<Cloneables>;
    readonly keysThere: (id: EnvironmentId) => Effect.Effect<KeysThere, NotFound>;
    readonly branches: (
      of: BranchesOf,
    ) => Effect.Effect<RepositoryRefs, CloneProblem | NotFound | EnvironmentUnavailable>;
    /**
     * Tells how far it is, and ends with the folder. Nothing is there under that name before all of it is. It goes on
     * without whoever listens, for as long as the plugin runs. An agent has only the accounts of its thread for it; a
     * person who asks has all.
     */
    readonly clone: (
      wanted: NewClone,
      among?: ReadonlyArray<Account>,
    ) => Stream.Stream<CloneStep, CloneProblem | NotFound | EnvironmentUnavailable>;
  }
>()("@loft/plugin-coding/server/Clones") {}

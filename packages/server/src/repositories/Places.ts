import type { ProjectId } from "@loft/domain/Project";
import type { KnownRepository, Whereabouts } from "@loft/plugin/server/Projects";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/** Finds out where the threads of a project are now. */
export class Places extends Context.Service<
  Places,
  {
    readonly of: (id: ProjectId) => Effect.Effect<Whereabouts>;
    /** The repositories that threads of each zone have worked in. */
    readonly repositories: Effect.Effect<ReadonlyArray<KnownRepository>>;
  }
>()("@loft/server/repositories/Places") {}

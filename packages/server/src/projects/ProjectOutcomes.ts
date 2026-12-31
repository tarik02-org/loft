import type { PluginId } from "@loft/domain/Plugin";
import type { Outcome } from "@loft/domain/ProjectOutcome";
import type { KnownOutcomes } from "@loft/plugin/server/Outcomes";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

/** What plugins know of the work of projects, for as long as they run. */
export class ProjectOutcomes extends Context.Service<
  ProjectOutcomes,
  {
    readonly register: (plugin: PluginId, outcomes: KnownOutcomes) => Effect.Effect<void, never, Scope.Scope>;
    /** Nothing is done while a plugin cannot say what it knows: it might say "not yet". */
    readonly all: Effect.Effect<ReadonlyArray<Outcome>>;
  }
>()("@loft/server/projects/ProjectOutcomes") {}

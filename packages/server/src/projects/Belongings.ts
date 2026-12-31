import type { ProjectId } from "@loft/domain/Project";
import type { KeptFor } from "@loft/domain/ProjectMove";
import type { PluginBelongings } from "@loft/plugin/server/Belongings";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

/** What others keep for projects. What a plugin has is known for as long as that runs. */
export class Belongings extends Context.Service<
  Belongings,
  {
    readonly register: (belongings: PluginBelongings) => Effect.Effect<void, never, Scope.Scope>;
    readonly of: (ids: ReadonlyArray<ProjectId>) => Effect.Effect<ReadonlyArray<KeptFor>>;
  }
>()("@loft/server/projects/Belongings") {}

import type { ProjectId } from "@loft/domain/Project";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/** Which projects have a thread that works, or that goes on by itself soon. What threads do is known above of this. */
export class AtWork extends Context.Service<AtWork, { readonly projects: Effect.Effect<ReadonlySet<ProjectId>> }>()(
  "@loft/server/projects/AtWork",
) {}

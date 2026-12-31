import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { PortalProblem } from "../Portal.ts";

/** The domain below which portals are. */
export class Domain extends Context.Service<
  Domain,
  {
    readonly now: Effect.Effect<string | null>;
    /** Whether this server has one. It is asked for each message, so without a trip to the database. */
    readonly isThere: Effect.Effect<boolean>;
    readonly set: (domain: string | null) => Effect.Effect<void, PortalProblem>;
    /** What keeps it from leading here, in a sentence; `null` if nothing does. */
    readonly check: Effect.Effect<string | null, PortalProblem>;
  }
>()("@loft/plugin-portal/server/Domain") {}

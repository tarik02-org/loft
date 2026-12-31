import type { Limits, TokenId } from "@loft/domain/Auth";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/** How far accesses from outside go now, whatever they could do when somebody wrote with one. */
export class AccessLimits extends Context.Service<
  AccessLimits,
  {
    /**
     * Of each of these, in their order; `null` for one without limits. One that is gone, has run out, is turned off or
     * cannot be read reaches nothing: it never becomes one without limits.
     */
    readonly of: (ids: ReadonlyArray<TokenId>) => Effect.Effect<ReadonlyArray<Limits | null>>;
  }
>()("@loft/server/auth/AccessLimits") {}

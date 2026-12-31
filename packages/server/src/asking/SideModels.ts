import type { UsageByModel } from "@loft/domain/Engine";
import type { Asker, Models } from "@loft/plugin/server/Models";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/**
 * Asks models something beside a conversation, by the engines, which can speak to providers: at once where they can
 * do that, or else with a session that is there for that alone.
 */
export class SideModels extends Context.Service<
  SideModels,
  Pick<Models["Service"], "ask" | "askFor" | "offered" | "small"> & {
    /** Counts what somebody else has asked beside a conversation, as what is asked here. */
    readonly count: (of: Asker, used: UsageByModel) => Effect.Effect<void>;
  }
>()("@loft/server/asking/SideModels") {}

import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { Speaking, SpokenItem } from "../Spoken.ts";
import type { ItemRef } from "../contract/Forge.ts";

/** Whatever account sees it. */
export interface Subject extends Omit<ItemRef, "accountId"> {
  /** Of its host. */
  readonly address: string;
}

/**
 * Which pull requests and issues threads have spoken of or touched, by what stands in them. `Links` has what they are
 * about, which somebody said or a branch shows, and which is looked at on its host again and again.
 */
export class Spoken extends Context.Service<
  Spoken,
  {
    /** By threads of the project, the last ones first, as far as it may use an account on their hosts. */
    readonly inProject: (id: ProjectId) => Effect.Effect<ReadonlyArray<SpokenItem>>;
    /** The same by one thread, whether or not it may use an account there. */
    readonly ofThread: (id: ThreadId) => Effect.Effect<ReadonlyArray<Subject>>;
    /** The threads that spoke of it, whichever account they would see it with, the last ones first. */
    readonly speakers: (ref: ItemRef) => Effect.Effect<ReadonlyArray<Speaking>>;
  }
>()("@loft/plugin-coding/server/Spoken") {}

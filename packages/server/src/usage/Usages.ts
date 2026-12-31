import type { NotFound } from "@loft/domain/error";
import type { ThreadId } from "@loft/domain/Thread";
import type { ThreadUsage } from "@loft/domain/Usage";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/** What agents have used in a thread and what that cost. `History` writes it down with what they said. */
export class Usages extends Context.Service<
  Usages,
  {
    readonly thread: (id: ThreadId) => Effect.Effect<ThreadUsage, NotFound>;
  }
>()("@loft/server/usage/Usages") {}

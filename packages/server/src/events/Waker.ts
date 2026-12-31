import type { NotFound } from "@loft/domain/error";
import type { ThreadId } from "@loft/domain/Thread";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/** Wakes threads for what no person wrote or was asked, by itself, and as often as the settings allow. */
export class Waker extends Context.Service<
  Waker,
  {
    /** Wakes one at once for what waits there, as a person wants that. It counts as any other wake. */
    readonly wakeNow: (id: ThreadId) => Effect.Effect<void, NotFound>;
  }
>()("@loft/server/events/Waker") {}

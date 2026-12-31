import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/** How the app tells of what a person has started, wherever they are by then: with toasts, or as a phone does it. */
export class Teller extends Context.Service<
  Teller,
  {
    /** For a moment, with what there is to do about it. */
    readonly done: (
      says: string,
      action?: { readonly name: string; readonly onAct: () => void },
    ) => Effect.Effect<void>;
    /** What did not work and why, until the person puts it away. There is one of the same `what`. */
    readonly failed: (what: string, why: unknown) => Effect.Effect<void>;
    /** It is tried again, so what was said of the last time is over. */
    readonly again: (what: string) => Effect.Effect<void>;
  }
>()("@loft/plugin/host/Teller") {}

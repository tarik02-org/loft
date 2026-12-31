import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { Kept } from "./Kept.ts";

/** What the shell remembers from one start to the next, in `shell.json`. */
export class KeptStore extends Context.Service<
  KeptStore,
  {
    readonly now: Effect.Effect<Kept>;
    /** Counts from now on, and is written soon after; the last of it before the shell ends. */
    readonly change: (change: (before: Kept) => Kept) => Effect.Effect<void>;
  }
>()("@loft/desktop/KeptStore") {}

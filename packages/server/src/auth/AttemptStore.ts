import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/** When an address, and all together, have all of their attempts back, in milliseconds since the epoch. */
export interface Full {
  readonly own: number;
  readonly all: number;
}

/** The table `attempts`: how often was tried what strangers may try, such as the password, at all servers together. */
export class AttemptStore extends Context.Service<
  AttemptStore,
  {
    /** Puts what comes of the one that is there in its place. Nobody else changes it meanwhile, and nothing if it fails. */
    readonly change: <E>(
      at: string,
      who: string,
      next: (full: Full) => Effect.Effect<Full, E>,
    ) => Effect.Effect<void, E>;
    /** Gives an address all of its attempts back. */
    readonly forget: (at: string, who: string) => Effect.Effect<void>;
  }
>()("@loft/server/auth/AttemptStore") {}

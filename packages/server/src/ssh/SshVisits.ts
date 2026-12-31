import type { EnvironmentUnavailable, Visit } from "@loft/domain/Environment";
import type { Rejected } from "@loft/domain/error";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import type * as Stream from "effect/Stream";

import type { Identity } from "../auth/Auth.ts";

type Token = Extract<Identity, { readonly _tag: "Token" }>;

/** The two ends of a connection that `ssh` has at somebody's computer. */
export interface SshLine<E> {
  readonly came: Stream.Stream<Uint8Array, E>;
  readonly send: (bytes: Uint8Array) => Effect.Effect<void, E>;
  /** For the person, beside the bytes. */
  readonly say: (words: string) => Effect.Effect<void, E>;
}

/** Whoever is in environments by `loft ssh`: the person, as far as the access of that computer goes. */
export class SshVisits extends Context.Service<
  SshVisits,
  {
    /** The names of those that an access gets into. */
    readonly names: (who: Token) => Effect.Effect<ReadonlyArray<string>>;
    /**
     * Connects with an SSH server of its own in the environment, until either end has gone, or the access gets there no
     * more. It wakes one that sleeps, and keeps it awake.
     */
    readonly visit: <E>(
      who: Token,
      name: string,
      line: SshLine<E>,
    ) => Effect.Effect<void, E | EnvironmentUnavailable | Rejected, Scope.Scope>;
    /** Those of now, one for each connection. */
    readonly list: Effect.Effect<ReadonlyArray<Visit>>;
  }
>()("@loft/server/ssh/SshVisits") {}

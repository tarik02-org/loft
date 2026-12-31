import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";

/** With what TLS is answered. */
export interface Answering {
  /** As PEM: that of the key, and those by which each key before it has signed for the next one. */
  readonly certificates: string;
  readonly key: Redacted.Redacted;
  /** The hash of the key: `@loft/domain/ownTls`. */
  readonly pin: string;
}

/** TLS that Loft answers itself, for a network where nobody has a certificate for it. */
export class OwnTls extends Context.Service<
  OwnTls,
  {
    /** Nothing where a proxy does that. */
    readonly now: Effect.Effect<Answering | undefined>;
    /** The same, and again each time that the key has changed. */
    readonly each: Stream.Stream<Answering | undefined>;
    /** Waits until TLS is answered with another key than the one of this pin. It may be so already. */
    readonly changedFrom: (pin: string | undefined) => Effect.Effect<void>;
    /** The pin for who comes by the address of this Loft: nothing if TLS does not get here by it, or nobody needs it. */
    readonly offered: Effect.Effect<string | undefined>;
    /** Answers with another key from now on. Who knows the one before goes over to it by itself. */
    readonly newKey: Effect.Effect<void>;
  }
>()("@loft/server/secrets/OwnTls") {}

/** What `changedFrom` does, by all that `each` tells. */
export const otherThan = (each: Stream.Stream<Answering>, pin: string | undefined): Effect.Effect<void> =>
  each.pipe(
    Stream.filter((answering) => answering.pin !== pin),
    Stream.runHead,
    Effect.asVoid,
  );

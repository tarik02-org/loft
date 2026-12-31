import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";

/** Both as PEM. */
export interface Certified {
  readonly certificate: string;
  readonly key: Redacted.Redacted;
}

/** What one answers TLS with. */
export class Certificates extends Context.Service<
  Certificates,
  {
    /** A new key, with a certificate that it has signed itself and that does not run out. */
    readonly make: Effect.Effect<Certified>;
    /**
     * The same for a key that comes after another one, which signs for it. `signer` is for later, when this key has signed for
     * the next one: it is shown behind that.
     */
    readonly makeAfter: (before: Redacted.Redacted) => Effect.Effect<Certified & { readonly signer: string }>;
    /** The public key of a certificate, in the form of which everybody takes the hash. */
    readonly keyOf: (certificate: string) => Uint8Array;
    /** That of whoever answers at this address; none if nobody speaks TLS there. */
    readonly keyAt: (address: Pick<URL, "hostname" | "port">) => Effect.Effect<Uint8Array | undefined>;
  }
>()("@loft/server/secrets/Certificates") {}

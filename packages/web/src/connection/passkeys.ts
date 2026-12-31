import { NoPasskey } from "@loft/client/connection/place";
import type { Place } from "@loft/client/connection/place";
import * as ErrorText from "@loft/utils/ErrorText";
import { WebAuthnError, startAuthentication, startRegistration } from "@simplewebauthn/browser";
import * as Effect from "effect/Effect";

import { host } from "#/host/here.ts";

export const hasPasskeys = host.hasPasskeys();

/** What the server takes by default: Ed25519, P-256 and RSA. */
const ALGORITHMS = [-8, -7, -257];

/** Says in short what WebAuthn says at length. */
const saidOf = (error: unknown): string =>
  error instanceof WebAuthnError && error.code === "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED"
    ? "This device already has a passkey for Loft"
    : error instanceof Error && error.name === "NotAllowedError"
      ? "The browser didn't return a passkey"
      : ErrorText.of(error);

const asked = <A>(ceremony: () => Promise<A>): Effect.Effect<A, NoPasskey> =>
  Effect.tryPromise({ try: ceremony, catch: (cause) => new NoPasskey({ message: saidOf(cause), cause }) });

export const passkeys: Place["passkeys"] = {
  ask: ({ challenge, rpId }) =>
    asked(() => startAuthentication({ optionsJSON: { challenge, rpId, userVerification: "required" } })),
  make: ({ challenge, rpId, known }) =>
    asked(() =>
      startRegistration({
        optionsJSON: {
          challenge,
          rp: { id: rpId, name: "Loft" },
          // There is one person, and an authenticator keeps one passkey for each.
          user: { id: "b3duZXI", name: "Loft", displayName: "Loft" },
          pubKeyCredParams: ALGORITHMS.map((alg) => ({ alg, type: "public-key" })),
          excludeCredentials: known.map((id) => ({ id, type: "public-key" })),
          authenticatorSelection: { residentKey: "required", requireResidentKey: true, userVerification: "required" },
          attestation: "none",
        },
      }),
    ),
};

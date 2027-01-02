import * as Domain from "@loft/domain/Auth";
import { verifyAuthenticationResponse, verifyRegistrationResponse } from "@simplewebauthn/server";
import * as Effect from "effect/Effect";

import { makeChallenges } from "./challenges.ts";
import { OwnerStore } from "./OwnerStore.ts";

const refusedPasskey = () => new Domain.SignInRefused({ reason: "Passkey" });

/** The owner's passkeys, and what they have still to sign. */
export const makePasskeys = Effect.fn("makePasskeys")(function* () {
  const store = yield* OwnerStore;
  const challenges = yield* makeChallenges();

  return {
    challenge: challenges.issue(),
    add: Effect.fn("Auth.addPasskey")(function* ({ name, credential }: Domain.NewPasskey, origin: string) {
      const host = new URL(origin).hostname;
      let challenge = "";
      const { registrationInfo: info } = yield* Effect.tryPromise({
        try: () =>
          verifyRegistrationResponse({
            response: credential,
            expectedChallenge: (said) => {
              challenge = said;
              return true;
            },
            expectedOrigin: origin,
            expectedRPID: host,
          }),
        catch: refusedPasskey,
      });
      if (info === undefined || !(yield* challenges.redeem(challenge))) {
        return yield* refusedPasskey();
      }
      const { id, publicKey, counter } = info.credential;
      yield* store.addPasskey({ credential: id, name, host, publicKey, counter });
    }),
    /** Refuses an answer that is of none, or that was given before. */
    check: Effect.fnUntraced(function* (answer: Domain.PasskeyAnswer, origin: string) {
      const host = new URL(origin).hostname;
      const passkey = yield* store.passkey(answer.id, host);
      if (passkey === undefined) {
        return yield* refusedPasskey();
      }
      let challenge = "";
      const { verified, authenticationInfo: info } = yield* Effect.tryPromise({
        try: () =>
          verifyAuthenticationResponse({
            response: answer,
            expectedChallenge: (said) => {
              challenge = said;
              return true;
            },
            expectedOrigin: origin,
            expectedRPID: host,
            credential: { id: answer.id, publicKey: Uint8Array.from(passkey.publicKey), counter: passkey.counter },
          }),
        catch: refusedPasskey,
      });
      if (!verified || !(yield* challenges.redeem(challenge))) {
        return yield* refusedPasskey();
      }
      // Again, as another sign-in may have counted on since it was read.
      if (!(yield* store.countPasskey(answer.id, info.newCounter))) {
        return yield* refusedPasskey();
      }
      return undefined;
    }),
  };
});

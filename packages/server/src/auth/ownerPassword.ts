import { atomically } from "@loft/database/statements";
import * as Domain from "@loft/domain/Auth";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Semaphore from "effect/Semaphore";
import * as Password from "effect/crypto/Password";
import * as SqlClient from "effect/sql/SqlClient";

import type { Visitor } from "../site/Site.ts";
import { makeSharedAttempts } from "./attempts.ts";
import { OwnerStore } from "./OwnerStore.ts";

/** The same letters can be typed in several ways, which differ by keyboard. */
const typed = (password: string) => Redacted.make(password.normalize("NFKC"));

/** The one password that there is, and how often strangers may try it. */
export const makeOwnerPassword = Effect.fn("makeOwnerPassword")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* OwnerStore;
  const passwords = yield* Password.Password;
  const attempts = yield* makeSharedAttempts("password");
  // Each takes 64 MB for a moment, and strangers may ask for it.
  const hashing = yield* Semaphore.make(1);

  const check = Effect.fnUntraced(function* (password: string, { address }: Visitor) {
    yield* attempts.take(address, yield* store.isSignedInAt(address));
    const hash = yield* store.password;
    if (hash === undefined) {
      return yield* new Domain.SignInRefused({ reason: "NoPassword" });
    }
    if (!(yield* hashing.withPermit(passwords.verify(typed(password), hash)).pipe(Effect.orDie))) {
      return yield* new Domain.SignInRefused({ reason: "Password" });
    }
    yield* attempts.forgive(address);
    return hash;
  });

  return {
    check,
    hashOf: (password: string) => hashing.withPermit(passwords.hash(typed(password))).pipe(Effect.orDie),
    /** What is done by a password, as long as it is still the one: checking it takes a while, and it may be reset meanwhile. */
    whileItIs: <A>(hash: string, effect: Effect.Effect<A>) =>
      store.holdsPassword(hash).pipe(
        Effect.flatMap((isHeld) => (isHeld ? effect : new Domain.SignInRefused({ reason: "Password" }))),
        atomically,
        Effect.provideService(SqlClient.SqlClient, sql),
      ),
  };
});

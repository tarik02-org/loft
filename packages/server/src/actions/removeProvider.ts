import { makeAtomically, orDieAway } from "@loft/database/Store";
import type { CredentialRef } from "@loft/domain/Credential";
import type { ProviderName } from "@loft/domain/Provider";
import { isInNone } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import * as SqlError from "effect/sql/SqlError";

import { Credentials } from "../credentials/Credentials.ts";
import { GivenCredentials } from "../credentials/GivenCredentials.ts";
import { makeUsers } from "../keychain/users.ts";
import { Providers } from "../providers/Providers.ts";

/**
 * Forgets a provider, and with it the key that was written for it, unless something else uses that by now. What cannot
 * be read counts as such a use: a key that stays can still be deleted by a person.
 */
export const removeProvider = Effect.fn("removeProvider")(function* (name: ProviderName) {
  const credentials = yield* Credentials;
  const given = yield* GivenCredentials;
  const providers = yield* Providers;
  const atomically = yield* makeAtomically();
  const { choosing } = yield* makeUsers();

  const isUsed = (key: CredentialRef) =>
    Effect.gen(function* () {
      const users = yield* choosing;
      const grants = yield* given.all;
      const about = (yield* credentials.list).find(({ ref }) => ref === key);
      return (
        users.some(([ref]) => ref === key) ||
        grants.some(({ ref }) => ref === key) ||
        // Agents may ask for it.
        (about !== undefined && !isInNone(about.zones))
      );
    }).pipe(
      Effect.catchDefect((defect) =>
        // That is for the transaction, which starts again or ends.
        SqlError.isSqlError(defect)
          ? Effect.die(defect)
          : Effect.as(
              Effect.logWarning("The key of a provider stays, as it cannot be read what else uses it", {
                credential: key,
                error: defect,
              }),
              true,
            ),
      ),
    );

  yield* Effect.gen(function* () {
    const key = yield* providers.remove(name);
    if (key !== null && !(yield* isUsed(key))) {
      yield* Effect.ignore(credentials.remove(key), {
        log: "Warn",
        message: "The key of a provider that was removed is still there",
      });
    }
  }).pipe(atomically, orDieAway);
});

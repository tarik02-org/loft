import * as Domain from "@loft/domain/Auth";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";
import * as Kdf from "effect/crypto/Kdf";
import * as Password from "effect/crypto/Password";
import * as SqlClient from "effect/sql/SqlClient";

import { SecretsLive } from "../secrets/SecretsLive.ts";
import { isOnOwnComputer } from "../site/ownComputer.ts";
import { makeApiTokens } from "./apiTokens.ts";
import { AttemptStoreLive } from "./AttemptStoreLive.ts";
import { Auth } from "./Auth.ts";
import { makeIdentities } from "./identities.ts";
import { makeOwnerPassword } from "./ownerPassword.ts";
import { makePasskeys } from "./passkeys.ts";
import { OwnerStore } from "./OwnerStore.ts";
import { OwnerStoreLive } from "./OwnerStoreLive.ts";
import { redeemOwnSignIn } from "./ownSignIn.ts";
import { makeStarting } from "./sessions.ts";
import { dropSetupLink, issueSetupLink, redeemSetupLink } from "./setupLink.ts";

export const makeAuth = Effect.fn("makeAuth")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const password = yield* makeOwnerPassword();
  const passkeys = yield* makePasskeys();
  const store = yield* OwnerStore;
  const start = yield* makeStarting();
  const tokens = yield* makeApiTokens();
  const { identify, ended, look, revoking } = yield* makeIdentities();
  const services = yield* Effect.context<
    Effect.Services<ReturnType<typeof issueSetupLink>> | Effect.Services<ReturnType<typeof redeemOwnSignIn>>
  >();
  const isOwnComputer = yield* Effect.orDie(isOnOwnComputer);
  const redeeming = yield* Semaphore.make(1);

  // On their own computer nobody needs one, and it would be in a log that stays there.
  if (!isOwnComputer && (yield* store.password) === undefined) {
    const link = yield* issueSetupLink();
    yield* Effect.logInfo("Loft has no password yet. Set it with this link, which works once:", { link });
  }

  const status = Effect.fn("Auth.status")(function* (host: string) {
    const isFor = (yield* store.passkeys).some((one) => one.host === host);
    return { password: (yield* store.password) !== undefined, passkeys: isFor };
  });

  const setUp: Auth["Service"]["setUp"] = Effect.fn("Auth.setUp")(function* ({ secret, password: wanted }, visitor) {
    const link = yield* redeeming
      .withPermit(redeemSetupLink(secret))
      .pipe(Effect.provideContext(services), Effect.orDie);
    if (link === undefined) {
      return yield* new Domain.SignInRefused({ reason: "SetupLink" });
    }
    const hash = yield* password.hashOf(wanted);
    if (link === "Reset") {
      yield* revoking(sql.withTransaction(Effect.andThen(store.setPassword(hash), store.endSessions())));
    } else if (!(yield* store.addPassword(hash))) {
      return yield* new Domain.SignInRefused({ reason: "SetupLink" });
    }
    return yield* start(visitor);
  });

  const signIn: Auth["Service"]["signIn"] = Effect.fn("Auth.signIn")(function* ({ password: said, device }, visitor) {
    const known = yield* password.check(said, visitor);
    return yield* password.whileItIs(known, start(visitor, device));
  });

  const signInHere: Auth["Service"]["signInHere"] = Effect.fn("Auth.signInHere")(function* ({ secret }, visitor) {
    const isRight =
      isOwnComputer && (yield* redeemOwnSignIn(secret).pipe(Effect.provideContext(services), Effect.orDie));
    return isRight ? yield* start(visitor) : yield* new Domain.SignInRefused({ reason: "Here" });
  });

  const setPassword: Auth["Service"]["setPassword"] = Effect.fn("Auth.setPassword")(function* ({ next }) {
    if (!(yield* store.addPassword(yield* password.hashOf(next)))) {
      return yield* new Domain.SignInRefused({ reason: "HasPassword" });
    }
    return undefined;
  });

  const changePassword: Auth["Service"]["changePassword"] = Effect.fn("Auth.changePassword")(function* (
    { current, next },
    session,
    visitor,
  ) {
    const known = yield* password.check(current, visitor);
    const hash = yield* password.hashOf(next);
    yield* Effect.orDie(Effect.provideContext(dropSetupLink(), services));
    yield* password.whileItIs(known, Effect.andThen(store.setPassword(hash), store.endSessions(session)));
    yield* look;
  });

  const sessions = store.sessions;

  const endSession: Auth["Service"]["endSession"] = Effect.fn("Auth.endSession")((id) =>
    revoking(store.endSession(id)),
  );

  const endOtherSessions: Auth["Service"]["endOtherSessions"] = Effect.fn("Auth.endOtherSessions")((current) =>
    revoking(store.endSessions(current)),
  );

  const challenge = passkeys.challenge;

  const passkeysInAuth = store.passkeys;

  const addPasskey = passkeys.add;

  const removePasskey = store.removePasskey;

  const signInWithPasskey: Auth["Service"]["signInWithPasskey"] = Effect.fn("Auth.signInWithPasskey")(
    function* (answer, origin, visitor) {
      yield* passkeys.check(answer, origin);
      return yield* start(visitor);
    },
  );

  const prove: Auth["Service"]["prove"] = Effect.fn("Auth.prove")((proof, origin, visitor) =>
    proof._tag === "Password"
      ? Effect.asVoid(password.check(proof.password, visitor))
      : passkeys.check(proof.answer, origin),
  );

  const tokensInAuth = tokens.list;

  const createToken = tokens.create;

  const changeLimits = tokens.change;

  const removeToken: Auth["Service"]["removeToken"] = Effect.fn("Auth.removeToken")((id) =>
    revoking(tokens.remove(id)),
  );

  return Auth.of({
    isOwnComputer,
    status,
    identify,
    ended,
    look,
    setUp,
    signIn,
    signInHere,
    setPassword,
    changePassword,
    sessions,
    endSession,
    endOtherSessions,
    challenge,
    passkeys: passkeysInAuth,
    addPasskey,
    removePasskey,
    signInWithPasskey,
    prove,
    tokens: tokensInAuth,
    createToken,
    changeLimits,
    removeToken,
  });
});

/** Passwords are hashed at full strength unless a test, which has no time for that, says otherwise. */
export const AuthLive = ({
  hashedBy = Kdf.argon2id(),
}: {
  readonly hashedBy?: Kdf.Argon2id;
} = {}) =>
  Layer.effect(Auth, makeAuth()).pipe(
    Layer.provide([AttemptStoreLive, OwnerStoreLive, SecretsLive, Password.layer({ algorithm: hashedBy })]),
  );

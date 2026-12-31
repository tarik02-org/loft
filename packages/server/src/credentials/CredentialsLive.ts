import { atomically, throughOutages } from "@loft/database/statements";
import { CredentialRef, plainNameOf } from "@loft/domain/Credential";
import { NotFound, Rejected } from "@loft/domain/error";
import { oauthAppSecretId } from "@loft/domain/Secret";
import { makeTurns } from "@loft/utils/turns";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { NoRedirects } from "../site/askOnce.ts";
import { carryNames } from "./carryNames.ts";
import { Credentials, NoToken, StoreUnavailable } from "./Credentials.ts";
import { CredentialStoreLive } from "./CredentialStoreLive.ts";
import { CredentialUses } from "./CredentialUses.ts";
import { OAuthApps } from "./OAuthApps.ts";
import { codeNow } from "./oneTimeCode.ts";
import { makeOwnStore, sameToken } from "./OwnStore.ts";
import { lasts, lastsLong, problemOf, renewed } from "./serviceTokens.ts";
import type { OAuthValue } from "./value.ts";

/** How often to look whether another server is done with renewing. */
const LOOK = Duration.millis(250);
/** How long to go on storing a new token while the database is away. Longer, it would keep the server from stopping. */
const STORING = Duration.minutes(5);

const taken = (ref: CredentialRef) =>
  new Rejected({ reason: "NameTaken", detail: `A credential called ${plainNameOf(ref)} already exists` });

export const makeCredentials = Effect.fn("makeCredentials")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const http = yield* HttpClient.HttpClient;
  const apps = yield* OAuthApps;
  const uses = yield* CredentialUses;
  const scope = yield* Effect.scope;
  const store = yield* makeOwnStore();
  const { read, noteNotRenewed } = store;

  const oneAtATime = yield* makeTurns<CredentialRef>();

  const readToken = Effect.fnUntraced(function* (ref: CredentialRef) {
    const value = yield* read(ref);
    return value._tag === "OAuth" ? value : yield* new NotFound({ entity: "Credential", id: ref });
  });

  /** Waits for this server's turn. Nobody needs it any more once there is another token. */
  const turnFor = Effect.fnUntraced(function* (ref: CredentialRef, stale: OAuthValue) {
    while (sameToken(yield* readToken(ref), stale)) {
      const claimed = yield* store.claim(ref);
      if (claimed !== undefined) {
        return claimed;
      }
      yield* Effect.sleep(LOOK);
    }
    return undefined;
  });

  const renewNow = Effect.fnUntraced(function* <E, R>(
    ref: CredentialRef,
    stale: OAuthValue,
    renew: (current: OAuthValue) => Effect.Effect<OAuthValue, E, R>,
  ) {
    const turn = yield* turnFor(ref, stale);
    if (turn === undefined) {
      return yield* readToken(ref);
    }
    return yield* Effect.gen(function* () {
      const current = yield* readToken(ref);
      if (!sameToken(current, stale)) {
        return current;
      }
      const next = yield* renew(current);
      const kept = yield* throughOutages(store.replace(ref, current, next)).pipe(Effect.timeoutOption(STORING));
      if (kept._tag === "None") {
        return yield* new StoreUnavailable({ detail: "the database is away" });
      }
      // Without it, a person or another server was faster, and theirs is the one everyone will use.
      return kept.value ? next : yield* readToken(ref);
    }).pipe(
      // A new token ends the turn by itself; after anything else, the next one need not wait for its end.
      Effect.ensuring(store.release(ref, turn)),
      // A refresh token that was used and not stored is lost.
      Effect.uninterruptible,
    );
  });

  const renew: Credentials["Service"]["renew"] = (ref, stale, renewWith) =>
    renewNow(ref, stale, renewWith).pipe(
      oneAtATime(ref),
      // Not a child of who asks: a person who stops an agent must not stop this halfway.
      Effect.forkIn(scope),
      Effect.flatMap(Fiber.join),
    );

  const current = Effect.fn("Credentials.current")(function* (ref: CredentialRef) {
    const value = yield* read(ref);
    if (value._tag !== "OAuth" || value.renewal._tag !== "Service") {
      return value;
    }
    const { grant } = value.renewal;
    if (lastsLong(value, yield* Clock.currentTimeMillis)) {
      return value;
    }
    const next =
      value.refreshToken === null
        ? value
        : yield* renew(ref, value, (stored) =>
            renewed(ref, grant, stored).pipe(
              Effect.provideService(OAuthApps, apps),
              Effect.provideService(HttpClient.HttpClient, http),
            ),
          ).pipe(
            // Only now, as nothing may come between a new token and its store.
            Effect.tap(() =>
              Effect.flatMap(apps.knownAs(grant), (app) =>
                app === undefined ? Effect.void : uses.record(oauthAppSecretId(app.id), { by: "signIn", at: ref }),
              ),
            ),
            Effect.tapErrorTag("NoToken", ({ detail }) => noteNotRenewed(ref, detail)),
            Effect.catchTag("NoToken", (error) =>
              // It ends soon, but is good until then, and the service may be back by the next time.
              Effect.flatMap(Clock.currentTimeMillis, (now) =>
                lasts(value, now) ? Effect.succeed(value) : Effect.fail(error),
              ),
            ),
          );
    const now = yield* Clock.currentTimeMillis;
    return lasts(next, now)
      ? next
      : yield* new NoToken({ ref, reason: "SignIn", detail: problemOf(next, now) ?? "Sign in again." });
  });

  return Credentials.of({
    list: store.list,
    madeAs: (newId) => Effect.map(store.list, (kept) => kept.find((one) => one.madeAs === newId)?.ref),
    read,
    current,
    codeNow: Effect.fn("Credentials.codeNow")(function* (ref) {
      const seed = yield* store.readCode(ref);
      return seed === undefined ? undefined : yield* codeNow(seed);
    }),
    passkey: store.readPasskey,
    savePasskey: store.savePasskey,
    previous: store.readPrevious,
    forgetPrevious: store.forgetPrevious,
    create: Effect.fn("Credentials.create")(function* (credential, value) {
      return (yield* store.create(credential, value)) ? undefined : yield* taken(credential.ref);
    }),
    put: Effect.fn("Credentials.put")(function* (before, credential, value) {
      if (before !== null) {
        const isThere = yield* store.write({ ...credential, ref: before }, value).pipe(
          Effect.as(true),
          Effect.catchTag("NotFound", (error) =>
            // A zone may be gone as well.
            error.entity === "Credential" ? Effect.succeed(false) : Effect.fail(error),
          ),
        );
        if (isThere) {
          return before;
        }
      }
      for (let count = 1; ; count += 1) {
        const ref = count === 1 ? credential.ref : CredentialRef.make(`${credential.ref}-${count}`);
        if (yield* store.create({ ...credential, ref }, value)) {
          return ref;
        }
      }
    }),
    write: store.write,
    keepFor: store.keepFor,
    move: Effect.fn("Credentials.move")(
      function* (ref, home) {
        return (yield* store.move(ref, home)) ? yield* carryNames(ref, home.to, home.projectId) : yield* taken(home.to);
      },
      atomically,
      Effect.provideService(SqlClient.SqlClient, sql),
    ),
    renew,
    noteNotRenewed,
    remove: Effect.fn("Credentials.remove")(function* (ref) {
      yield* store.remove(ref);
      // Another one may get its name.
      yield* uses.forget(ref);
    }),
  });
});

export const CredentialsLive = Layer.effect(Credentials, makeCredentials()).pipe(
  Layer.provide([CredentialStoreLive, NoRedirects]),
);

import { query } from "@loft/database/statements";
import { now } from "@loft/database/time";
import { millisOf, rows, uuid } from "@loft/database/Store";
import * as Domain from "@loft/domain/Auth";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { makeSecretMaking } from "../secrets/token.ts";
import type { Visitor } from "../site/Site.ts";
import { isOffIn, makeAccesses } from "./accesses.ts";
import type { Identity, SecretOf } from "./Auth.ts";
import { OWN_PATH } from "./ProgramSignIns.ts";
import { OwnerStore } from "./OwnerStore.ts";

type Token = Extract<Identity, { readonly _tag: "Token" }>;

/** How often what goes on looks again whether its session has expired. */
const RECHECK = Duration.minutes(1);

const tableOf = ({ isLimited }: Pick<Token, "isLimited">) => (isLimited ? "limited_tokens" : "api_tokens");

/**
 * Whoever has the secret of such a row is let in, so its end is read too. Limits that nobody can read let nobody in
 * either.
 */
const tokenRows = rows(
  Schema.Struct({
    id: Domain.TokenId,
    name: Domain.ApiToken.fields.name,
    limits: Domain.ApiToken.fields.limits,
    resource: Schema.NullOr(Schema.String),
    expiresAt: Domain.ApiToken.fields.expiresAt,
    isStale: Schema.Boolean,
    isOff: Schema.Boolean,
  }),
);

const standingRows = rows(Schema.Struct({ isOff: Schema.Boolean }));

/** Whose a secret is, and until when that holds. */
export const makeIdentities = Effect.fn("makeIdentities")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* OwnerStore;
  const { secrets } = yield* makeAccesses();
  const { hashOf } = yield* makeSecretMaking();
  /** Says that something was revoked. */
  const revoked = yield* PubSub.unbounded<void>();

  const standingOf = Effect.fnUntraced(function* (identity: Identity) {
    if (identity._tag === "Session") {
      return (yield* store.hasSession(identity.id)) ? "Good" : "Gone";
    }
    const [found] = yield* query(
      standingRows(sql`
        SELECT ${isOffIn(sql)} AS "isOff" FROM ${sql(tableOf(identity))}
        WHERE id = ${uuid(identity.id)} AND (expires_at IS NULL OR expires_at > ${yield* now})
      `),
    );
    return found === undefined ? "Gone" : found.isOff ? "Off" : "Good";
  });
  const look = Effect.asVoid(PubSub.publish(revoked, undefined));

  const session = Effect.fnUntraced(function* (hash: string, of: "App" | "Browser", visitor: Visitor) {
    const found = yield* store.session(hash, of);
    if (found?.isStale === true) {
      yield* store.seeSession(found.id, visitor);
    }
    return found && ({ _tag: "Session", id: found.id, until: found.expiresAt } as const);
  });
  const token = Effect.fnUntraced(function* (hash: string) {
    const time = yield* now;
    const [row] = yield* query(
      tokenRows(sql`
        SELECT id::text, name, limits, resource, ${millisOf(sql, "expires_at")} AS "expiresAt",
          coalesce(used_at < ${time} - interval '1 minute', true) AS "isStale", ${isOffIn(sql)} AS "isOff"
        FROM ${secrets} WHERE hash = ${hash} AND (expires_at IS NULL OR expires_at > ${time})
      `),
    );
    if (row === undefined) {
      return undefined;
    }
    const { id, name, limits, resource, expiresAt: until, isStale, isOff } = row;
    const found: Token = { _tag: "Token", id, name, isLimited: limits !== null, isOff, resource, until };
    if (isStale) {
      yield* query(sql`UPDATE ${sql(tableOf(found))} SET used_at = ${time} WHERE id = ${uuid(id)}`);
    }
    return found;
  });

  return {
    identify: Effect.fn("Auth.identify")(function* (
      from: SecretOf,
      secret: string,
      visitor: Visitor,
    ): Effect.fn.Return<Identity | undefined> {
      const hash = yield* hashOf(secret);
      return yield* from === "Token" ? token(hash) : session(hash, from, visitor);
    }, Effect.orDie),
    ended: Effect.fn("Auth.ended")(function* (identity: Identity) {
      const changes = yield* PubSub.subscribe(revoked);
      // The program `loft` gets a new token each hour, and a connection into an environment is not to end with the old one.
      const isOwn = identity._tag === "Token" && identity.resource?.endsWith(OWN_PATH) === true;
      const until =
        identity._tag === "Token" && identity.until !== null && !isOwn ? identity.until : Number.POSITIVE_INFINITY;
      for (;;) {
        const left = until - (yield* Clock.currentTimeMillis);
        const standing = left <= 0 ? "Gone" : yield* standingOf(identity);
        if (standing !== "Good") {
          return standing;
        }
        yield* Effect.timeoutOption(PubSub.take(changes), Math.min(left, Duration.toMillis(RECHECK)));
      }
    }, Effect.scoped),
    look,
    /** Has all whose access goes with a change know it at once. */
    revoking: <A, E, R>(change: Effect.Effect<A, E, R>) => Effect.andThen(Effect.orDie(change), look),
  };
});

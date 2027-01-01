import { inserted, query, rejectable } from "@loft/database/statements";
import { now } from "@loft/database/time";
import { rows } from "@loft/database/Store";
import * as Domain from "@loft/domain/Auth";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Digest from "effect/crypto/Digest";
import * as Mac from "effect/crypto/Mac";
import * as Base64Url from "effect/encoding/Base64Url";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { makeSecretMaking } from "../secrets/token.ts";
import { encodeLimits, makeAccesses } from "./accesses.ts";
import { Auth } from "./Auth.ts";
import { DEVICE_GRANT } from "./ProgramSignIns.ts";
import type { IssuedTokens, TokenRefused } from "./ProgramSignIns.ts";
import type { AskingToWait, makeWaitingPrograms } from "./waitingPrograms.ts";
import { VERIFIER } from "./programRequest.ts";

const CODE_LASTS = Duration.minutes(5);
const ACCESS_LASTS = Duration.hours(1);
/** From the last renewal on. */
const REFRESH_LASTS = Duration.days(60);
/** In the place of an address that a browser goes back to, where there is none. */
const NO_BROWSER = "";

const asIds = rows(Schema.Struct({ id: Schema.String }));
const asAccesses = rows(Schema.Struct({ id: Domain.TokenId }));
const Found = Schema.Struct({
  accessId: Domain.TokenId,
  client: Schema.String,
  resource: Schema.String,
  isUsed: Schema.Boolean,
  isOver: Schema.Boolean,
  limits: Domain.Limits,
});
const asCodes = rows(Schema.Struct({ ...Found.fields, redirectUri: Schema.String, challenge: Schema.String }));
const asRefreshes = rows(Found);

const refused = (error: TokenRefused["error"]): TokenRefused => ({ _tag: "TokenRefused", error });

const bytesOf = (text: string) => new TextEncoder().encode(text);

/**
 * Programs renew for each of several requests at once, and again where an answer was lost. For so long after its first use
 * a token still renews: only after that is it somebody else who has it.
 */
const RENEWS_TWICE = "1 minute";

const stolen = (accessId: Domain.TokenId) => ({ _tag: "Stolen", accessId }) as const;

interface Grant extends Omit<AskingToWait, "code"> {
  readonly limits: Domain.Limits;
  readonly days: number | null;
  readonly browser?: { readonly redirectUri: string; readonly challenge: string };
}

export const makeProgramGrants = Effect.fnUntraced(function* (
  heard: Effect.Success<ReturnType<typeof makeWaitingPrograms>>["heard"],
) {
  const auth = yield* Auth;
  const { claimName } = yield* makeAccesses();
  const sql = yield* SqlClient.SqlClient;
  const digest = yield* Digest.Digest;
  const { fresh, hashOf } = yield* makeSecretMaking;
  const until = (time: Statement.Fragment, lasts: Duration.Duration) =>
    sql`${time} + make_interval(secs => ${Duration.toSeconds(lasts)}::float8)`;

  /** A new access, with the secret that its program brings back once for its tokens. */
  const give = Effect.fnUntraced(
    function* ({ name, limits, days, secret, client, browser, resource }: Grant) {
      const time = yield* now;
      // Those that no program came back for.
      yield* sql`
        DELETE FROM limited_tokens l USING access_codes c
        WHERE c.access_id = l.id AND c.expires_at < ${time}
          AND NOT EXISTS (SELECT 1 FROM access_tokens t WHERE t.access_id = l.id)
      `;
      const kept = yield* claimName(name);
      // It is found by its own tokens, so what would be the secret of one made by hand is known to nobody.
      const { id } = yield* sql`
        INSERT INTO limited_tokens (name, hash, limits, created_at, expires_at) VALUES (
          ${kept}, ${yield* hashOf(yield* fresh)}, ${yield* Effect.orDie(encodeLimits(limits))}::text::jsonb,
          ${time}, ${time} + make_interval(days => ${days}::int)
        ) RETURNING id::text
      `.pipe(asIds, inserted);
      yield* sql`
        INSERT INTO access_codes (hash, access_id, client, redirect_uri, challenge, resource, expires_at) VALUES (
          ${secret}, ${id}, ${client}, ${browser?.redirectUri ?? NO_BROWSER}, ${browser?.challenge ?? ""},
          ${resource}, ${until(time, CODE_LASTS)}
        )
      `;
    },
    sql.withTransaction,
    rejectable,
  );

  const issue = Effect.fnUntraced(function* ({ accessId, client, resource, limits }: typeof Found.Type) {
    const time = yield* now;
    const [access, refresh] = [`loft_${yield* fresh}`, `loft_${yield* fresh}`];
    yield* sql`DELETE FROM access_tokens WHERE access_id = ${accessId} AND expires_at < ${time}`;
    yield* sql`
      INSERT INTO access_tokens (hash, access_id, kind, client, resource, expires_at) VALUES
        (${yield* hashOf(access)}, ${accessId}, 'access', ${client}, ${resource}, ${until(time, ACCESS_LASTS)}),
        (${yield* hashOf(refresh)}, ${accessId}, 'refresh', ${client}, ${resource}, ${until(time, REFRESH_LASTS)})
    `;
    return {
      _tag: "IssuedTokens",
      access: Redacted.make(access),
      refresh: Redacted.make(refresh),
      lasts: Duration.toSeconds(ACCESS_LASTS),
      isReadOnly: limits.every(({ level }) => level === "read"),
    } satisfies IssuedTokens;
  });

  /** Of a new access, by the hash of what its program brings. Whatever is wrong with it, it is good for one try. */
  const spend = Effect.fnUntraced(function* (hash: string) {
    const time = yield* now;
    const [found] = yield* asCodes(sql`
      SELECT c.access_id::text AS "accessId", c.client, c.resource, c.redirect_uri AS "redirectUri", c.challenge,
        c.used_at IS NOT NULL AS "isUsed", c.expires_at < ${time} AS "isOver", l.limits
      FROM access_codes c JOIN limited_tokens l ON l.id = c.access_id WHERE c.hash = ${hash} FOR UPDATE OF c
    `);
    yield* sql`UPDATE access_codes SET used_at = ${time} WHERE hash = ${hash} AND used_at IS NULL`;
    return found;
  });

  const byCode = Effect.fnUntraced(function* (form: URLSearchParams) {
    const [code, verifier] = [form.get("code") ?? "", form.get("code_verifier") ?? ""];
    const found = yield* spend(yield* hashOf(code));
    if (found === undefined) {
      return refused("invalid_grant");
    }
    if (found.isUsed) {
      return stolen(found.accessId);
    }
    const challenge = yield* Effect.orDie(digest.digest(Digest.sha256, bytesOf(verifier)));
    const isTheirs =
      !found.isOver &&
      found.client === (yield* hashOf(form.get("client_id") ?? "")) &&
      found.redirectUri === form.get("redirect_uri") &&
      VERIFIER.test(verifier) &&
      Mac.timingSafeEqual(bytesOf(found.challenge), bytesOf(Base64Url.encode(challenge)));
    if (!isTheirs) {
      return refused("invalid_grant");
    }
    return found.resource === form.get("resource") ? yield* issue(found) : refused("invalid_target");
  });

  /** For a program that waited. Until somebody has answered there is nothing of it in the database. */
  const byWaiting = Effect.fnUntraced(function* (form: URLSearchParams) {
    const secret = yield* hashOf(form.get("device_code") ?? "");
    // It asks every two seconds, for as long as nobody has answered.
    const reply = yield* heard(secret);
    if (reply !== "gone") {
      return refused(reply === "waits" ? "authorization_pending" : "access_denied");
    }
    const found = yield* spend(secret);
    if (found === undefined) {
      return refused("expired_token");
    }
    if (found.isUsed) {
      return stolen(found.accessId);
    }
    const isTheirs =
      !found.isOver &&
      found.redirectUri === NO_BROWSER &&
      found.client === (yield* hashOf(form.get("client_id") ?? ""));
    return isTheirs ? yield* issue(found) : refused("invalid_grant");
  });

  const byRefresh = Effect.fnUntraced(function* (form: URLSearchParams) {
    const time = yield* now;
    const hash = yield* hashOf(form.get("refresh_token") ?? "");
    const [found] = yield* asRefreshes(sql`
      SELECT t.access_id::text AS "accessId", t.client, t.resource,
        coalesce(t.used_at < ${time} - ${RENEWS_TWICE}::interval, false) AS "isUsed",
        t.expires_at < ${time} OR coalesce(l.expires_at < ${time}, false) AS "isOver", l.limits
      FROM access_tokens t JOIN limited_tokens l ON l.id = t.access_id
      WHERE t.hash = ${hash} AND t.kind = 'refresh' FOR UPDATE OF t
    `);
    if (found === undefined || found.client !== (yield* hashOf(form.get("client_id") ?? ""))) {
      return refused("invalid_grant");
    }
    if (found.isUsed) {
      return stolen(found.accessId);
    }
    if (found.isOver) {
      return refused("invalid_grant");
    }
    if (found.resource !== form.get("resource")) {
      return refused("invalid_target");
    }
    yield* sql`UPDATE access_tokens SET used_at = coalesce(used_at, ${time}) WHERE hash = ${hash}`;
    return yield* issue(found);
  });

  const exchange = Effect.fn("ProgramSignIns.exchange")(function* (form: URLSearchParams) {
    if ([...form.keys()].some((name) => form.getAll(name).length > 1)) {
      return refused("invalid_request");
    }
    const exchanged =
      form.get("grant_type") === "authorization_code"
        ? byCode(form)
        : form.get("grant_type") === "refresh_token"
          ? byRefresh(form)
          : form.get("grant_type") === DEVICE_GRANT
            ? byWaiting(form)
            : Effect.succeed(refused("unsupported_grant_type"));
    const outcome = yield* query(sql.withTransaction(exchanged));
    if (outcome._tag === "Stolen") {
      yield* Effect.logWarning("An access was ended, as a secret of it was used twice", { row: outcome.accessId });
      yield* auth.removeToken(outcome.accessId);
      return refused("invalid_grant");
    }
    return outcome;
  });

  const revoke = Effect.fn("ProgramSignIns.revoke")(function* (form: URLSearchParams) {
    const [hash, client] = [yield* hashOf(form.get("token") ?? ""), yield* hashOf(form.get("client_id") ?? "")];
    const found = yield* query(
      asAccesses(sql`
        SELECT access_id::text AS id FROM access_tokens WHERE hash = ${hash} AND client = ${client}
      `),
    );
    yield* Effect.forEach(found, ({ id }) => auth.removeToken(id), { discard: true });
  });

  return { fresh, hashOf, give, exchange, revoke };
});

import { inserted, query, rejectable } from "@loft/database/statements";
import { now } from "@loft/database/time";
import { rows } from "@loft/database/Store";
import * as Domain from "@loft/domain/Auth";
import { Rejected } from "@loft/domain/error";
import { strangersName } from "@loft/domain/hiddenText";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Mac from "effect/crypto/Mac";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Result from "effect/Result";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { Changes } from "../changes/Changes.ts";
import { Secrets } from "../secrets/Secrets.ts";
import { hashSecret, newSecret } from "../secrets/token.ts";
import { encodeLimits, makeAccesses } from "./accesses.ts";
import { Auth } from "./Auth.ts";
import { MCP_PATH, OWN_PATH, ProgramSignIns } from "./ProgramSignIns.ts";
import type { IssuedTokens, TokenRefused } from "./ProgramSignIns.ts";
import { makeWaitingPrograms, WAITS } from "./waitingPrograms.ts";

const CODE_LASTS = Duration.minutes(5);
const ACCESS_LASTS = Duration.hours(1);
/** By its name in the protocol. */
export const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";
/** From the last renewal on. */
const REFRESH_LASTS = Duration.days(60);
const SEALED_FOR = "program of OAuth";

const Program = Schema.fromJsonString(
  Schema.Struct({ name: Schema.String, redirectUris: Schema.Array(Schema.String) }),
);
const encodeProgram = Schema.encodeEffect(Program);
const decodeProgram = Schema.decodeUnknownEffect(Program);

const LOCAL = new Set(["127.0.0.1", "[::1]", "localhost"]);
/** The program `loft` is the person's own, on their computer: it reaches what they do. */
const OWN_LIMITS: Domain.Limits = [{ level: "full", reach: { _tag: "Everywhere" } }];
/** In the place of an address that a browser goes back to, where there is none. */
const NO_BROWSER = "";
/** Of Base32, which has no two that look alike. */
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
/** What a browser, the system or Loft itself opens, in the place of an app that waits for the answer. */
const NEVER = new Set(
  [
    ["about", "blob", "data", "file", "filesystem", "ftp", "javascript", "resource", "vbscript", "view-source"],
    ["ws", "wss", "chrome", "chrome-extension", "chrome-untrusted", "devtools", "edge", "moz-extension", "intent"],
    ["mailto", "tel", "callto", "sms", "smsto", "mms", "sip", "sips", "facetime", "facetime-audio", "geo", "maps"],
    ["afp", "nfs", "smb", "ldap", "ldaps", "rdp", "vnc", "ssh", "sftp", "telnet", "help", "shell", "search-ms"],
    ["loft", "itms", "itms-apps", "itms-services", "market", "webcal", "feed", "magnet"],
  ].flatMap((schemes) => schemes.map((scheme) => `${scheme}:`)),
);
/** Without a host behind it, what comes after a scheme may be anything that whoever knows the scheme does. */
const WITH_HOST = /^[a-z][a-z\d+.-]*:\/\/[^/?#]/i;
/** But for a scheme that is a domain turned around, with a path behind one slash: RFC 8252, 7.1. */
const OF_DOMAIN = /^[a-z][a-z\d+-]*\.[a-z\d+.-]*:\/(?!\/)/i;
/** Those by which Windows and macOS open their own settings and tools. */
const OF_SYSTEM = /^(?:ms-|x-apple)/;

/**
 * Over HTTPS, to a program on the person's own machine, or to an app that has a scheme of its own, such as `cursor:`.
 * Any app can claim such a scheme: the page of consent says so, and the code is of no use without its verifier.
 */
export function mayLeadTo(address: string): boolean {
  if (address.length > 2000 || !URL.canParse(address) || /[\s#\\]/.test(address)) {
    return false;
  }
  const { protocol, hostname, username, password } = new URL(address);
  const isPlaced = OF_DOMAIN.test(address) || (hostname !== "" && WITH_HOST.test(address));
  if (username !== "" || password !== "" || !isPlaced) {
    return false;
  }
  return protocol === "http:" ? LOCAL.has(hostname) : !NEVER.has(protocol) && !OF_SYSTEM.test(protocol);
}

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

const invalid = (detail: string) => new Rejected({ reason: "Invalid", detail });
const refused = (error: TokenRefused["error"]): TokenRefused => ({ _tag: "TokenRefused", error });

/** SHA-256 in Base64url, and a verifier as long as the protocol wants it. */
const CHALLENGE = /^[\w-]{43}$/;
const VERIFIER = /^[\w.~-]{43,128}$/;
const bytesOf = (text: string) => new TextEncoder().encode(text);

const backTo = (redirectUri: string, state: string | null, origin: string, answer: Record<string, string>) => {
  const address = new URL(redirectUri);
  // Beside what is there already, which is a part of what was registered.
  for (const [name, value] of Object.entries({ ...answer, ...(state === null ? {} : { state }), iss: origin })) {
    address.searchParams.set(name, value);
  }
  return address.href;
};

/** The ID of an access whose secret came a second time, so somebody else has it too; or what is wrong; or tokens. */
/**
 * Programs renew for each of several requests at once, and again where an answer was lost. For so long after its first use
 * a token still renews: only after that is it somebody else who has it.
 */
const RENEWS_TWICE = "1 minute";

type Outcome = IssuedTokens | TokenRefused | { readonly _tag: "Stolen"; readonly accessId: Domain.TokenId };
const stolen = (accessId: Domain.TokenId): Outcome => ({ _tag: "Stolen", accessId });

export const makeProgramSignIns = Effect.fn("makeProgramSignIns")(function* () {
  const auth = yield* Auth;
  const { claimName } = yield* makeAccesses();
  const secrets = yield* Secrets;
  const random = yield* SecureRandom.SecureRandom;
  const waiting = yield* makeWaitingPrograms((yield* Changes).tell("programs"));
  const sql = yield* SqlClient.SqlClient;
  const digest = yield* Digest.Digest;
  const services = yield* Effect.context<
    Effect.Services<typeof newSecret> | Effect.Services<ReturnType<typeof hashSecret>>
  >();
  const hashOf = (secret: string) => Effect.provideContext(hashSecret(secret), services);
  const fresh = Effect.provideContext(newSecret, services);
  const until = (time: Statement.Fragment, lasts: Duration.Duration) =>
    sql`${time} + make_interval(secs => ${Duration.toSeconds(lasts)}::float8)`;

  const programOf = (clientId: string) =>
    Effect.gen(function* () {
      const sealed = Result.getOrUndefined(Base64Url.decode(clientId));
      return sealed === undefined
        ? undefined
        : yield* Effect.flatMap(secrets.open(sealed, SEALED_FOR), (opened) => decodeProgram(Redacted.value(opened)));
    }).pipe(Effect.orElseSucceed(() => undefined));

  /**
   * What an address of a program asks for. What is wrong with it is told to the person, and the browser goes nowhere:
   * anybody can register an address, so otherwise a link to Loft would lead wherever somebody wants.
   */
  const read = Effect.fnUntraced(function* (text: string, origin: string) {
    const asked = new URLSearchParams(text);
    const names = ["client_id", "redirect_uri", "response_type", "code_challenge", "code_challenge_method", "resource"];
    if ([...names, "state", "scope"].some((name) => asked.getAll(name).length > 1)) {
      return yield* invalid("The app sent the same parameter twice.");
    }
    const [clientId = "", redirectUri = "", responseType, challenge = "", method, resource] = names.map(
      (name) => asked.get(name) ?? undefined,
    );
    const program = yield* programOf(clientId);
    if (program === undefined) {
      return yield* invalid("Loft doesn't know this app. Start the sign-in again in the app.");
    }
    // To the letter: whoever may change a part of it gets the code.
    if (!program.redirectUris.includes(redirectUri)) {
      return yield* invalid("The app asked Loft to answer to an address it hasn't registered.");
    }
    if (responseType !== "code" || method !== "S256" || !CHALLENGE.test(challenge)) {
      return yield* invalid("The app uses a way to sign in that Loft doesn't support.");
    }
    const isOwn = resource === `${origin}${OWN_PATH}`;
    if (!isOwn && resource !== `${origin}${MCP_PATH}`) {
      return yield* invalid(`The app asked for a different server. This one is ${origin}${MCP_PATH}.`);
    }
    // It reaches everything, so nothing on another machine gets it by this way.
    if (isOwn && !(new URL(redirectUri).protocol === "http:" && LOCAL.has(new URL(redirectUri).hostname))) {
      return yield* invalid("Only an app on the same computer as this browser can ask for that.");
    }
    return { clientId, redirectUri, challenge, resource, state: asked.get("state"), program, isOwn };
  });

  /** A new access, with the secret that its program brings back once for its tokens. */
  const give = Effect.fnUntraced(function* ({
    name,
    limits,
    days,
    secret,
    client,
    redirectUri,
    challenge,
    resource,
  }: {
    readonly name: string;
    readonly limits: Domain.Limits;
    readonly days: number | null;
    /** As a hash, and so is `client`. */
    readonly secret: string;
    readonly client: string;
    readonly redirectUri: string;
    readonly challenge: string;
    readonly resource: string;
  }) {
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
        ${secret}, ${id}, ${client}, ${redirectUri}, ${challenge}, ${resource}, ${until(time, CODE_LASTS)}
      )
    `;
  });
  const giving = (access: Parameters<typeof give>[0]) => give(access).pipe(sql.withTransaction, rejectable);

  const issue = Effect.fnUntraced(function* ({
    accessId,
    client,
    resource,
    limits,
  }: Pick<typeof Found.Type, "accessId" | "client" | "resource" | "limits">) {
    const time = yield* now;
    const [access, refresh] = [`loft_${yield* fresh}`, `loft_${yield* fresh}`];
    yield* sql`DELETE FROM access_tokens WHERE access_id = ${accessId} AND expires_at < ${time}`;
    yield* sql`
      INSERT INTO access_tokens (hash, access_id, kind, client, resource, expires_at) VALUES
        (${yield* hashOf(access)}, ${accessId}, 'access', ${client}, ${resource}, ${until(time, ACCESS_LASTS)}),
        (${yield* hashOf(refresh)}, ${accessId}, 'refresh', ${client}, ${resource}, ${until(time, REFRESH_LASTS)})
    `;
    return {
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

  const byCode = Effect.fnUntraced(function* (
    form: URLSearchParams,
  ): Effect.fn.Return<Outcome, Effect.Error<ReturnType<typeof issue>>> {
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
  const byWaiting = Effect.fnUntraced(function* (
    form: URLSearchParams,
  ): Effect.fn.Return<Outcome, Effect.Error<ReturnType<typeof issue>>> {
    const secret = yield* hashOf(form.get("device_code") ?? "");
    // It asks every two seconds, for as long as nobody has answered.
    const heard = yield* waiting.heard(secret);
    if (heard !== "gone") {
      return refused(heard === "waits" ? "authorization_pending" : "access_denied");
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

  const byRefresh = Effect.fnUntraced(function* (
    form: URLSearchParams,
  ): Effect.fn.Return<Outcome, Effect.Error<ReturnType<typeof issue>>> {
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

  return ProgramSignIns.of({
    register: Effect.fn("ProgramSignIns.register")(function* (program) {
      if (program.redirectUris.length === 0 || !program.redirectUris.every(mayLeadTo)) {
        return undefined;
      }
      const text = yield* Effect.orDie(encodeProgram(program));
      return Base64Url.encode(yield* secrets.seal(Redacted.make(text), SEALED_FOR));
    }),
    look: Effect.fn("ProgramSignIns.look")(function* (text, origin) {
      const { program, redirectUri, isOwn } = yield* read(text, origin);
      return { name: strangersName(program.name), leadsTo: redirectUri, isOwn };
    }),
    agree: Effect.fn("ProgramSignIns.agree")(function* ({ query: text, name, limits, days }, origin) {
      const { clientId, redirectUri, challenge, resource, state, isOwn } = yield* read(text, origin);
      const chosen = isOwn ? OWN_LIMITS : limits;
      if (chosen === null) {
        return yield* invalid("Say what it reaches");
      }
      const code = yield* fresh;
      yield* giving({
        name,
        limits: chosen,
        days,
        secret: yield* hashOf(code),
        client: yield* hashOf(clientId),
        redirectUri,
        challenge,
        resource,
      });
      return backTo(redirectUri, state, origin, { code });
    }),
    wait: Effect.fn("ProgramSignIns.wait")(function* ({ clientId, resource }, address) {
      const program = yield* programOf(clientId);
      if (program === undefined || resource !== `${address}${OWN_PATH}`) {
        return undefined;
      }
      const secret = yield* fresh;
      const letters = Array.from(yield* Effect.orDie(random.randomBytes(8)), (byte) => LETTERS.charAt(byte % 32)).join(
        "",
      );
      const code = `${letters.slice(0, 4)}-${letters.slice(4)}`;
      const hasRoom = yield* waiting.add({
        code,
        name: strangersName(program.name),
        secret: yield* hashOf(secret),
        client: yield* hashOf(clientId),
        resource,
      });
      return hasRoom ? { secret: Redacted.make(secret), code, lasts: Duration.toSeconds(WAITS) } : undefined;
    }),
    waiting: waiting.list,
    letIn: Effect.fn("ProgramSignIns.letIn")(function* ({ code, name }) {
      const one = yield* waiting.find(code);
      if (one === undefined) {
        return yield* invalid("This app is no longer waiting. Start the sign-in again in the app.");
      }
      const { secret, client, resource } = one;
      yield* giving({
        name,
        limits: OWN_LIMITS,
        days: null,
        secret,
        client,
        redirectUri: NO_BROWSER,
        challenge: "",
        resource,
      });
      yield* waiting.forget(one);
      return undefined;
    }),
    refuse: Effect.fn("ProgramSignIns.refuse")(function* (code) {
      const one = yield* waiting.find(code);
      yield* one === undefined ? Effect.void : waiting.refuse(one);
    }),
    exchange: Effect.fn("ProgramSignIns.exchange")(function* (form) {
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
      if ("_tag" in outcome && outcome._tag === "Stolen") {
        yield* Effect.logWarning("An access was ended, as a secret of it was used twice", { row: outcome.accessId });
        yield* auth.removeToken(outcome.accessId);
        return refused("invalid_grant");
      }
      return outcome;
    }),
    revoke: Effect.fn("ProgramSignIns.revoke")(function* (form) {
      const [hash, client] = [yield* hashOf(form.get("token") ?? ""), yield* hashOf(form.get("client_id") ?? "")];
      const found = yield* query(
        asAccesses(sql`
        SELECT access_id::text AS id FROM access_tokens WHERE hash = ${hash} AND client = ${client}
      `),
      );
      yield* Effect.forEach(found, ({ id }) => auth.removeToken(id), { discard: true });
    }),
  });
});

export const ProgramSignInsLive = Layer.effect(ProgramSignIns, makeProgramSignIns());

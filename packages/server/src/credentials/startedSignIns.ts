import { ask, rows } from "@loft/database/Store";
import { now } from "@loft/database/time";
import { McpServerName } from "@loft/domain/McpServer";
import type { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";

import { Secrets } from "../secrets/Secrets.ts";
import { hashSecret, newSecret } from "../secrets/token.ts";

export const signInPlace = (stateHash: string) => `sign-in:${stateHash}`;

/** What is signed in to: a server, or without one a service. */
export type SignInOf = "McpServer" | "Service";

export interface AddedSignIn {
  /** What comes back with the browser, and who may finish it: both only as hashes. */
  readonly stateHash: string;
  readonly holderHash: string;
  readonly mcpServer: McpServerName | null;
  readonly sealed: Uint8Array;
  readonly isFromShell: boolean;
}

/** What is signed in to. */
export type SignedInTo = { readonly _tag: "McpServer"; readonly name: McpServerName } | { readonly _tag: "Service" };

/**
 * Who alone can finish it: the browser with this secret, or the agent of a thread. Its browser has no secret, or it could
 * go on by itself without what the person says to it.
 */
type Holder = string | undefined | { readonly threadId: ThreadId };

interface Started {
  /** What comes back in the callback, and was told to nobody but the page. */
  readonly state: string;
  /** A browser without a secret from another sign-in gets one. */
  readonly browser: Holder;
  /** All that finishing it takes. */
  readonly rest: Redacted.Redacted;
  /** Whether the desktop app began it, which the page is not opened in. */
  readonly isFromShell: boolean;
}

const asBegun = rows(Schema.Struct({ isFromShell: Schema.Boolean }));
const asTaken = rows(Schema.Struct({ mcpServer: Schema.NullOr(McpServerName), sealed: Schema.Uint8Array }));

/**
 * The table `sign_ins`: those on a page of somebody else that wait for the person to come back. After an hour they are not
 * there any more. What was started for an MCP server goes when that is changed or removed.
 */
export const makeSignInQueries = Effect.fn("makeSignInQueries")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const openOne = (of: SignInOf, stateHash: string) =>
    Effect.map(
      now,
      (time) => sql`
        state_hash = ${stateHash} AND mcp_server IS ${of === "Service" ? sql`NULL` : sql`NOT NULL`}
          AND created_at >= ${time} - interval '1 hour'
      `,
    );

  return {
    add: Effect.fn("SignIns.add")(function* ({ stateHash, holderHash, mcpServer, sealed, isFromShell }: AddedSignIn) {
      const time = yield* now;
      yield* sql`DELETE FROM sign_ins WHERE created_at < ${time} - interval '1 hour'`;
      yield* sql`
        INSERT INTO sign_ins (state_hash, browser_hash, mcp_server, sealed, is_from_shell, created_at)
        VALUES (${stateHash}, ${holderHash}, ${mcpServer}, ${sealed}, ${isFromShell}, ${time})
      `;
    }),
    /** What there is to know of one that somebody else than this holder has begun. */
    ofOther: Effect.fn("SignIns.ofOther")(function* (of: SignInOf, stateHash: string, holderHash: string) {
      const [found] = yield* sql`
        SELECT is_from_shell AS "isFromShell" FROM sign_ins
        WHERE ${yield* openOne(of, stateHash)} AND browser_hash <> ${holderHash}
      `.pipe(asBegun);
      return found;
    }),
    /** Taken in the same step as it is found, so it counts once. For any other holder it stays, and nothing is found. */
    take: Effect.fn("SignIns.take")(function* (of: SignInOf, stateHash: string, holderHash: string) {
      const [found] = yield* sql`
        DELETE FROM sign_ins WHERE ${yield* openOne(of, stateHash)} AND browser_hash = ${holderHash}
        RETURNING mcp_server AS "mcpServer", sealed
      `.pipe(asTaken);
      return found;
    }),
  };
});
export type SignInQueries = Effect.Success<ReturnType<typeof makeSignInQueries>>;

/**
 * Sign-ins on pages of others that wait for the person to come back: to MCP servers, or to services. Each is good once,
 * for an hour, and only for the browser or the agent that started it.
 */
export const makeStartedSignInsWith = Effect.fn("makeStartedSignIns")(function* (store: SignInQueries) {
  const secrets = yield* Secrets;
  const digest = yield* Digest.Digest;
  const random = yield* SecureRandom.SecureRandom;
  const hash = (secret: string) => Effect.provideService(hashSecret(secret), Digest.Digest, digest);
  /** As the store has it, where no hash can be the same as a thread. */
  const holderOf = (holder: Holder) =>
    typeof holder === "object" ? Effect.succeed(`thread:${holder.threadId}`) : hash(holder ?? "");

  return {
    /** Answers with the secret that the browser has to bring back. */
    keep: Effect.fn("StartedSignIns.keep")(function* (
      { state, browser: known, rest, isFromShell }: Started,
      to: SignedInTo,
    ) {
      const stateHash = yield* hash(state);
      const sealed = yield* secrets.seal(rest, signInPlace(stateHash));
      const browser =
        typeof known === "string" ? known : yield* Effect.provideService(newSecret, SecureRandom.SecureRandom, random);
      const holderHash = yield* holderOf(typeof known === "object" ? known : browser);
      const mcpServer = to._tag === "McpServer" ? to.name : null;
      yield* ask(store.add({ stateHash, holderHash, mcpServer, sealed, isFromShell }));
      return browser;
    }),
    /** What there is to know of one that another browser has begun, for which it stays. */
    begunElsewhere: Effect.fn("StartedSignIns.begunElsewhere")(function* (
      of: SignInOf,
      callback: URLSearchParams,
      browser: string | undefined,
    ) {
      const stateHash = yield* hash(callback.get("state") ?? "");
      return yield* ask(store.ofOther(of, stateHash, yield* hash(browser ?? "")));
    }),
    /**
     * It counts once. Another browser finds nothing, and takes nothing from
     * the right one: who knows the state alone, as from a log, could otherwise sign us in as somebody else.
     */
    take: Effect.fn("StartedSignIns.take")(function* (of: SignInOf, callback: URLSearchParams, holder: Holder) {
      const stateHash = yield* hash(callback.get("state") ?? "");
      const found = yield* ask(store.take(of, stateHash, yield* holderOf(holder)));
      if (found === undefined) {
        return undefined;
      }
      const { mcpServer: name, sealed } = found;
      const to: SignedInTo = name === null ? { _tag: "Service" } : { _tag: "McpServer", name };
      return { to, rest: secrets.open(sealed, signInPlace(stateHash)) };
    }),
  };
});

export const makeStartedSignIns = Effect.fn("makeStartedSignIns")(function* () {
  return yield* makeStartedSignInsWith(yield* makeSignInQueries());
});

import { ask } from "@loft/database/Store";
import type { McpServerName } from "@loft/domain/McpServer";
import type { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";

import { Secrets } from "../secrets/Secrets.ts";
import { hashSecret, newSecret } from "../secrets/token.ts";
import { SignInStore } from "./SignInStore.ts";
import type { SignInOf } from "./SignInStore.ts";

export const signInPlace = (stateHash: string) => `sign-in:${stateHash}`;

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

/**
 * Sign-ins on pages of others that wait for the person to come back: to MCP servers, or to services. Each is good once,
 * for an hour, and only for the browser or the agent that started it.
 */
export const makeStartedSignIns = Effect.fn("makeStartedSignIns")(function* () {
  const store = yield* SignInStore;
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

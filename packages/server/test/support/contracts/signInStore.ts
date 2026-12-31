import type { McpServerName } from "@loft/domain/McpServer";
import { expect, layer } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import { SignInStore } from "../../../src/credentials/SignInStore.ts";
import type { AddedSignIn } from "../../../src/credentials/SignInStore.ts";

export class SignInGround extends Context.Service<
  SignInGround,
  {
    /** An MCP server that is there. */
    readonly server: Effect.Effect<McpServerName>;
  }
>()("@loft/server/test/SignInGround") {}

let made = 0;
/** One that no other test has. */
export const signInTo = (mcpServer: McpServerName | null, more: Partial<AddedSignIn> = {}): AddedSignIn => {
  made += 1;
  return {
    stateHash: `state-${made}`,
    holderHash: `holder-${made}`,
    mcpServer,
    sealed: Uint8Array.of(made),
    isFromShell: false,
    ...more,
  };
};

/** What a store of started sign-ins promises, wherever it keeps them. */
export const signInStoreContract = <E>(where: Layer.Layer<SignInStore | SignInGround, E>) => {
  layer(where)("a store of started sign-ins", (it) => {
    it.effect("gives one to who holds it, once, and only as what it was started for", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* SignInStore, yield* SignInGround];
        const name = yield* ground.server;
        const [server, service] = [signInTo(name), signInTo(null)];
        yield* store.add(server);
        yield* store.add(service);
        const wrong = [
          yield* store.take("McpServer", server.stateHash, service.holderHash),
          yield* store.take("Service", server.stateHash, server.holderHash),
          yield* store.take("McpServer", service.stateHash, service.holderHash),
          yield* store.take("McpServer", "unknown", server.holderHash),
        ];
        const taken = [
          yield* store.take("McpServer", server.stateHash, server.holderHash),
          yield* store.take("Service", service.stateHash, service.holderHash),
        ];
        expect(wrong).toEqual([undefined, undefined, undefined, undefined]);
        expect(taken).toEqual([
          { mcpServer: name, sealed: server.sealed },
          { mcpServer: null, sealed: service.sealed },
        ]);
        expect(yield* store.take("McpServer", server.stateHash, server.holderHash)).toBeUndefined();
      }),
    );

    it.effect("tells anybody but its holder that it was begun, and by what", () =>
      Effect.gen(function* () {
        const store = yield* SignInStore;
        const [shell, browser] = [signInTo(null, { isFromShell: true }), signInTo(null)];
        yield* store.add(shell);
        yield* store.add(browser);
        const seen = [
          yield* store.ofOther("Service", shell.stateHash, "somebody"),
          yield* store.ofOther("Service", browser.stateHash, "somebody"),
          yield* store.ofOther("Service", shell.stateHash, shell.holderHash),
          yield* store.ofOther("McpServer", shell.stateHash, "somebody"),
          yield* store.ofOther("Service", "unknown", "somebody"),
        ];
        expect(seen).toEqual([{ isFromShell: true }, { isFromShell: false }, undefined, undefined, undefined]);
        expect(yield* store.take("Service", shell.stateHash, shell.holderHash)).toBeDefined();
      }),
    );

    it.effect("has one for an hour", () =>
      Effect.gen(function* () {
        const store = yield* SignInStore;
        const one = signInTo(null);
        yield* store.add(one);
        yield* TestClock.adjust("59 minutes");
        const early = yield* store.ofOther("Service", one.stateHash, "somebody");
        yield* TestClock.adjust("2 minutes");
        expect(early).toBeDefined();
        expect(yield* store.ofOther("Service", one.stateHash, "somebody")).toBeUndefined();
        expect(yield* store.take("Service", one.stateHash, one.holderHash)).toBeUndefined();
      }),
    );
  });
};

import { query } from "@loft/database/statements";
import type { PluginSigner } from "@loft/domain/PluginSigner";
import { LOFT_KEYS, NAMESPACES, signedPlugin } from "@loft/domain/Signed";
import * as SshSignature from "@loft/utils/SshSignature";
import * as Effect from "effect/Effect";

import { invalid } from "./filesIn.ts";
import { PluginStore } from "./PluginStore.ts";

/** In the place of a key: signed with one of Loft's, or brought along by it. */
export const OF_LOFT = "loft";

/** Who has signed plugins, and what people call them. */
export const makeSigners = Effect.fn("makeSigners")(function* (keys = LOFT_KEYS) {
  const store = yield* PluginStore;
  const services = yield* Effect.context<Effect.Services<ReturnType<typeof SshSignature.signer>>>();
  return {
    /** The file as it was signed, and by whom. Nothing of it is read before. */
    of: Effect.fn("PluginSigners.of")(function* (file: Uint8Array) {
      const { unsigned, signature } = signedPlugin(file);
      if (signature === undefined) {
        return { unsigned, signedBy: null };
      }
      const key = yield* SshSignature.signer(unsigned, signature, NAMESPACES.plugin).pipe(
        Effect.provideContext(services),
      );
      return key === undefined
        ? yield* invalid("Its signature isn't valid: the plugin was changed after it was signed")
        : { unsigned, signedBy: keys.includes(key) ? OF_LOFT : key };
    }),
    isTrusted: (signedBy: string | null) =>
      signedBy === null || signedBy === OF_LOFT
        ? Effect.succeed(signedBy === OF_LOFT)
        : Effect.map(query(store.publishers), (all) => all.has(signedBy)),
    /** For people. */
    shown: Effect.fnUntraced(function* (signedBy: string | null) {
      if (signedBy === null) {
        return null;
      }
      const signer: PluginSigner =
        signedBy === OF_LOFT
          ? { _tag: "Loft" }
          : {
              _tag: "Publisher",
              name: (yield* query(store.publishers)).get(signedBy) ?? null,
              fingerprint: yield* Effect.provideContext(SshSignature.fingerprint(signedBy), services),
            };
      return signer;
    }),
    distrust: Effect.fn("PluginSigners.distrust")(function* (fingerprint: string) {
      for (const key of (yield* query(store.publishers)).keys()) {
        if ((yield* Effect.provideContext(SshSignature.fingerprint(key), services)) === fingerprint) {
          yield* query(store.distrust(key));
        }
      }
    }),
  };
});

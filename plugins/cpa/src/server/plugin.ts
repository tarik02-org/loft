import { Rejected } from "@loft/domain/error";
import { PROVIDERS } from "@loft/domain/TurnedOff";
import { NO_ZONE } from "@loft/domain/Zones";
import { Limits, NOTHING_BEFORE } from "@loft/plugin-usage/contract/Limits";
import type { KnownBefore } from "@loft/plugin-usage/contract/Limits";
import { whileThere } from "@loft/plugin/Others";
import { Keychain } from "@loft/plugin/server/Keychain";
import { answers } from "@loft/plugin/server/Rpcs";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { CpaRpcs, PLUGIN } from "../CpaRpcs.ts";
import { KeyStore, KeyStoreLive } from "./KeyStore.ts";
import { Management, ManagementLive } from "./Management.ts";
import type { Refusals } from "./Management.ts";
import { migrations, topics } from "./migrations.ts";

const handlersWith = (refusals: Refusals) =>
  CpaRpcs.toLayer(
    Effect.gen(function* () {
      const store = yield* KeyStore;
      const management = yield* Management;
      return CpaRpcs.of({
        keys: () => store.all,
        save: Effect.fnUntraced(function* (key) {
          yield* Effect.catchTag(
            management.limits(key, false, NOTHING_BEFORE),
            "NotManaged",
            ({ detail }) => new Rejected({ reason: { _tag: "Invalid" }, detail: `${detail}.` }),
          );
          yield* store.save(key);
          refusals.delete(key.provider);
        }),
        remove: ({ provider }) => store.remove(provider),
      });
    }),
  );

/** The keys, for who is about to delete one. */
const uses = Keychain.addMade(
  Effect.map(KeyStore, (store) => ({
    credentials: Effect.map(store.all, (keys) =>
      keys.map(({ provider, credential }) => ({
        credential,
        kindName: "Management key",
        name: provider,
        page: PROVIDERS,
        row: provider,
        zones: NO_ZONE,
        problem: null,
      })),
    ),
  })),
);

/** Has the page of usage ask for the accounts behind each provider that has a key. */
export const limitsWith = (refusals: Refusals) =>
  whileThere(
    Limits,
    Limits.addMade(
      Effect.gen(function* () {
        const store = yield* KeyStore;
        const management = yield* Management;
        return {
          providers: Effect.map(store.all, (keys) => keys.map(({ provider }) => provider)),
          ask: Effect.fn("cpa.ask")(function* (provider: string, starts: boolean, before: KnownBefore) {
            const key = (yield* store.all).find((one) => one.provider === provider);
            if (key === undefined || refusals.get(provider) === key.credential) {
              return undefined;
            }
            return yield* management.limits(key, starts, before).pipe(
              Effect.tapError((error) => {
                if (error.isRefused) {
                  refusals.set(provider, key.credential);
                }
                return Effect.logWarning("CLIProxyAPI did not tell of its accounts", { provider, error });
              }),
              Effect.orElseSucceed(() => undefined),
            );
          }),
        };
      }),
    ),
  );

export const cpaPlugin = ServerPlugin.make({
  id: PLUGIN,
  name: "CLIProxyAPI",
  description:
    "Shows the limits of each account behind a CLIProxyAPI. Add its management key in the menu of the provider.",
  isOffAtFirst: true,
  tables: { migrations, topics },
  layer: Layer.suspend(() => {
    const refusals: Refusals = new Map();
    return Layer.mergeAll(uses, limitsWith(refusals), Layer.provide(answers(CpaRpcs), handlersWith(refusals)));
  }).pipe(Layer.provide([KeyStoreLive, ManagementLive])),
});

export default cpaPlugin;

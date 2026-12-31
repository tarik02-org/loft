import { secretHandleId, secretHandleOf } from "@loft/domain/SecretHandle";
import type { ResolvedSecret } from "@loft/engine/Tool";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import type { ScriptId } from "./ScriptJournal.ts";
import { ScriptSecrets } from "./ScriptSecrets.ts";

const keyOf = ({ threadId, callId }: ScriptId) => `${threadId}\0${callId}`;

/** `ScriptSecrets` in memory, for tests without a database. */
export const ScriptSecretsTest = Layer.sync(ScriptSecrets, () => {
  const byScript = new Map<string, Map<string, ResolvedSecret>>();
  let next = 0;

  return ScriptSecrets.of({
    store: (script, secret, what) =>
      Effect.sync(() => {
        next += 1;
        const handleId = `testsecret${String(next).padStart(6, "0")}`;
        const key = keyOf(script);
        const entries = byScript.get(key) ?? new Map<string, ResolvedSecret>();
        entries.set(handleId, { value: secret, what });
        byScript.set(key, entries);
        return secretHandleOf(handleId);
      }),
    describe: (script, handle) => Effect.sync(() => byScript.get(keyOf(script))?.get(secretHandleId(handle))?.what),
    resolve: (script, handle) => Effect.sync(() => byScript.get(keyOf(script))?.get(secretHandleId(handle))),
    list: (script) => Effect.sync(() => [...(byScript.get(keyOf(script))?.values() ?? [])].map(({ value }) => value)),
    wipe: (script) =>
      Effect.sync(() => {
        byScript.delete(keyOf(script));
      }),
  });
});

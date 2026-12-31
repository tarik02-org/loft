import type { SecretHandle } from "@loft/domain/SecretHandle";
import type { ResolvedSecret } from "@loft/engine/Tool";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";

import type { ScriptId } from "./ScriptJournal.ts";

/**
 * Ephemeral, encrypted secrets held by a running script and referenced only by opaque `loft:secret/<id>` handles.
 * Each entry is scoped to one `(threadId, callId)` script and wiped as soon as that script ends.
 */
export class ScriptSecrets extends Context.Service<
  ScriptSecrets,
  {
    readonly store: (script: ScriptId, secret: Redacted.Redacted, what: string) => Effect.Effect<SecretHandle>;
    readonly describe: (script: ScriptId, handle: SecretHandle) => Effect.Effect<string | undefined>;
    readonly resolve: (script: ScriptId, handle: SecretHandle) => Effect.Effect<ResolvedSecret | undefined>;
    /** Opens all secrets currently held by this script, to repopulate masks when replaying after a restart. */
    readonly list: (script: ScriptId) => Effect.Effect<ReadonlyArray<Redacted.Redacted>>;
    readonly wipe: (script: ScriptId) => Effect.Effect<void>;
  }
>()("@loft/server/scripts/ScriptSecrets") {}

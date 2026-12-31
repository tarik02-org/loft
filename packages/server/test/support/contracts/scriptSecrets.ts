import { CallId } from "@loft/domain/CallId";
import { isSecretHandle, secretHandleOf } from "@loft/domain/SecretHandle";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

import { ScriptJournal } from "../../../src/scripts/ScriptJournal.ts";
import { ScriptSecrets } from "../../../src/scripts/ScriptSecrets.ts";
import { START, ScriptGround } from "./scriptJournal.ts";

/** What `ScriptSecrets` promises, whether backed by memory or PostgreSQL. */
export const scriptSecretsContract = <E>(where: Layer.Layer<ScriptSecrets | ScriptJournal | ScriptGround, E>) => {
  layer(where)("script secret handles", (it) => {
    const openScript = Effect.fnUntraced(function* (call = "call") {
      const id = { threadId: yield* (yield* ScriptGround).thread, callId: CallId.make(call) };
      yield* (yield* ScriptJournal).open(id, START);
      return { id, secrets: yield* ScriptSecrets };
    });

    it.effect("stores encrypted secrets behind opaque handles and resolves them only for the same script", () =>
      Effect.gen(function* () {
        const { id, secrets } = yield* openScript("script-1");
        const otherScript = { ...id, callId: CallId.make("script-2") };
        yield* (yield* ScriptJournal).open(otherScript, START);
        const { id: otherThread } = yield* openScript("script-1");

        const raw = ["xoxb", "1234567890", "abcdefghijklmnopqrstuvwx"].join("-");
        const handle = yield* secrets.store(id, Redacted.make(raw), "a token of Slack");
        expect(isSecretHandle(handle)).toBe(true);
        expect(handle).not.toContain("xoxb");

        expect(yield* secrets.describe(id, handle)).toBe("a token of Slack");
        expect(yield* secrets.describe(otherScript, handle)).toBeUndefined();
        expect(yield* secrets.describe(otherThread, handle)).toBeUndefined();
        expect((yield* secrets.list(id)).map(Redacted.value)).toEqual([raw]);

        const resolved = yield* secrets.resolve(id, handle);
        expect(resolved?.what).toBe("a token of Slack");
        expect(resolved === undefined ? undefined : Redacted.value(resolved.value)).toBe(raw);

        // Cannot be resolved by another script in the same thread, another thread, or an unknown handle.
        expect(yield* secrets.resolve(otherScript, handle)).toBeUndefined();
        expect(yield* secrets.resolve(otherThread, handle)).toBeUndefined();
        expect(yield* secrets.resolve(id, secretHandleOf("doesNotExist1234"))).toBeUndefined();
      }),
    );

    it.effect("wipes all handles of one script without touching another", () =>
      Effect.gen(function* () {
        const { id, secrets } = yield* openScript("first");
        const second = { ...id, callId: CallId.make("second") };
        yield* (yield* ScriptJournal).open(second, START);

        const firstHandle = yield* secrets.store(id, Redacted.make("secret-one"), "a token of Slack");
        const secondHandle = yield* secrets.store(second, Redacted.make("secret-two"), "a token of GitHub");

        yield* secrets.wipe(id);

        expect(yield* secrets.resolve(id, firstHandle)).toBeUndefined();
        const kept = yield* secrets.resolve(second, secondHandle);
        expect(kept === undefined ? undefined : Redacted.value(kept.value)).toBe("secret-two");
      }),
    );
  });
};

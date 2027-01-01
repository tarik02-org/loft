// @module-tag database
import { ModelId } from "@loft/domain/Model";
import { CredentialRef } from "@loft/domain/Credential";
import type { SentCredential } from "@loft/domain/MessageCredential";
import type { ThreadId } from "@loft/domain/Thread";
import type { ZoneId } from "@loft/domain/Zone";
import { onlyIn } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { expect, layer } from "@effect/vitest";

import { Requests } from "../src/access/Requests.ts";
import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Credentials } from "../src/credentials/Credentials.ts";
import { GivenCredentials } from "../src/credentials/GivenCredentials.ts";
import { pending, ThreadInbox } from "../src/history/ThreadInbox.ts";
import { Threads } from "../src/threads/Threads.ts";
import { environment, say, settled, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, resultOf, texts } from "./support/plain.ts";
import { tablesWith } from "./support/tablesWith.ts";
import { ofCredential, zoneSays } from "./support/policies.ts";
import { itemsOf, lastPosition } from "./support/threads.ts";

const VALUE = "given-9f/Zx+81kQwErTy";

let made = 0;
/** One that a person enters for a message. */
const entered = (zoneIds: ReadonlyArray<ZoneId> | null): Extract<SentCredential, { readonly _tag: "New" }> => {
  made += 1;
  return {
    _tag: "New",
    name: `given-${made}`,
    value: { _tag: "Secret", value: VALUE },
    zones: zoneIds === null ? null : onlyIn(...zoneIds),
  };
};
const refOf = ({ name }: { readonly name: string }) => CredentialRef.make(`loft/${name}`);

/** Sends a message with credentials, and answers with what the agent did then. */
const sayWith = Effect.fnUntraced(function* (id: ThreadId, text: string, credentials: ReadonlyArray<SentCredential>) {
  const threads = yield* Threads;
  const position = yield* lastPosition(id);
  yield* threads.enqueue(id, { source: "user", text, credentials });
  yield* (yield* AgentRunner).wake(id);
  return yield* settled(id, position);
});

const using = (ref: CredentialRef, cwd: string) =>
  call("bash", { command: `printf %s "$TOKEN" > token; echo "it is $TOKEN"`, cwd, credentials: { TOKEN: ref } });

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect(
    "lets commands use what came with a message without asking, and keeps the value out of the conversation",
    () =>
      Effect.gen(function* () {
        const env = yield* environment((yield* zone).id);
        const { id } = yield* thread([env]);
        const one = entered(null);
        const ref = refOf(one);
        const items = yield* sayWith(id, using(ref, env.cwd), [one]);
        const seen = {
          ref,
          items,
          asked: yield* (yield* Requests).ofThread(id),
          given: yield* (yield* FileSystem.FileSystem).readFileString(`${env.cwd}/token`),
          listed: resultOf(yield* say(id, call("list_credentials", {})))?.text,
          tables: yield* tablesWith(VALUE),
          controls: yield* tablesWith(ref),
        };
        expect(seen.items[0]?.content).toMatchObject({
          _tag: "User",
          credentials: [{ ref: seen.ref, kind: "secret" }],
        });
        expect(seen.given).toBe(VALUE);
        expect(resultOf(seen.items)?.text).toContain(`it is ${"*".repeat(VALUE.length)}`);
        expect(seen.asked).toEqual([]);
        expect(seen.listed).toContain(`${seen.ref} (secret, given to you here)`);
        expect(seen.tables).toEqual([]);
        // The name is there, so looking for the value would find it too.
        expect(seen.controls).toContain("thread_inbox");
      }),
  );

  it.effect("starts a thread with one, which a fork of it does not have", () =>
    Effect.gen(function* () {
      const one = entered(null);
      const { id } = yield* (yield* Threads).start("user", {
        place: { parentId: null, environmentIds: [] },
        model: ModelId.make("demo/echo"),
        effort: null,
        message: { text: "", attachmentIds: [], credentials: [one] },
      });
      yield* (yield* AgentRunner).wake(id);
      yield* settled(id, 0);
      const given = yield* GivenCredentials;
      const fork = yield* (yield* Threads).fork(id);
      expect([...(yield* given.here(id))]).toEqual([refOf(one)]);
      expect([...(yield* given.here(fork.id))]).toEqual([]);
    }),
  );

  it.effect("keeps nothing of what came with a message that was refused", () =>
    Effect.gen(function* () {
      const { id: zoneId } = yield* zone;
      yield* zoneSays(zoneId, ofCredential("loft/*", "never"));
      const { id } = yield* thread([yield* environment(zoneId)]);
      const one = entered(null);
      const threads = yield* Threads;
      const refused = yield* Effect.flip(threads.enqueue(id, { source: "user", text: "here", credentials: [one] }));
      expect(refused).toMatchObject({ _tag: "Rejected", reason: { _tag: "TurnedOff" } });
      expect((yield* (yield* Credentials).list).map(({ ref }) => ref)).not.toContain(refOf(one));
      expect(yield* pending(yield* ThreadInbox, id)).toEqual([]);
    }),
  );
  it.effect("does not name one that is gone to the agent when its message is written anew", () =>
    Effect.gen(function* () {
      const threads = yield* Threads;
      const { id } = yield* thread();
      const one = entered(null);
      const items = yield* sayWith(id, "use it", [one]);
      yield* (yield* GivenCredentials).takeBack(id, refOf(one));
      const position = items[0]?.position ?? 0;
      const message = { text: "use it again", attachmentIds: [] };
      const refused = yield* Effect.flip(
        threads.edit(id, { position, message: { ...message, credentials: [{ _tag: "Stored", ref: refOf(one) }] } }),
      );
      const seen = { refused, after: texts(yield* itemsOf(id)) };
      expect(seen.refused).toMatchObject({ _tag: "NotFound" });
      // The message that was to be replaced is still there.
      expect(seen.after).toContain("use it");
    }),
  );
});

// @module-tag database
import { OWN_STORE } from "@loft/domain/Credential";
import type { Answer } from "@loft/domain/Request";
import type { Word } from "@loft/domain/Permission";
import type { ThreadId } from "@loft/domain/Thread";
import { programHere } from "@loft/domain/testing/programHere";
import { onlyIn } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { expect, layer } from "@effect/vitest";

import { SaidByHand } from "../src/access/SaidByHand.ts";
import { Requests } from "../src/access/Requests.ts";
import { makeKeychain } from "../src/keychain/keychain.ts";
import { askedFor, environment, say, settled, thread, zone } from "./support/loft/acting.ts";
import { approved } from "./support/longer.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { forFile } from "./support/forFile.ts";
import { call, resultOf } from "./support/plain.ts";
import { ofKey, zoneSays } from "./support/policies.ts";

const found = await forFile(programHere("sops"));
const [hasSops, SOPS] = [found !== undefined, found ?? "sops"];
const PASSWORD = "tide-and-lantern-42";

/** An environment with a file of `sops` that only a key of its zone opens. */
const withFile = Effect.fnUntraced(function* (name: string, decrypt?: Word) {
  const fs = yield* FileSystem.FileSystem;
  const { id: zoneId } = yield* zone;
  const env = yield* environment(zoneId);
  const keychain = yield* makeKeychain();
  const ref = yield* keychain.create({
    store: OWN_STORE,
    name,
    description: "",
    zones: onlyIn(zoneId),
    value: { _tag: "NewAge" },
  });
  if (decrypt !== undefined) {
    yield* zoneSays(zoneId, ofKey(ref, "decrypt", decrypt));
  }
  const { id } = yield* thread([env]);
  yield* fs.writeFileString(`${env.cwd}/plain.yaml`, `password: ${PASSWORD}\nport: 5432\n`);
  const sops = (command: string) => call("bash", { cwd: env.cwd, credentials: { AGE: ref }, command });
  // Making a file takes the public key alone.
  yield* say(id, sops(`mkdir secrets && ${SOPS} encrypt --age "$AGE" plain.yaml > secrets/prod.yaml && rm plain.yaml`));
  return { id, ref, sops, open: sops(`${SOPS} decrypt secrets/prod.yaml`) };
});

const answering = Effect.fnUntraced(function* (id: ThreadId, text: string, answer: Answer | "always") {
  const before = (yield* settled(id, 0)).at(-1)?.position ?? 0;
  const request = yield* askedFor(id, text);
  yield* (yield* Requests).answer(request.id, answer === "always" ? yield* approved(request) : answer);
  return { ask: request.ask, result: resultOf(yield* settled(id, before)) };
});

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect.skipIf(!hasSops)("opens a file once somebody has allowed it by its name, and hides what is in it", () =>
    Effect.gen(function* () {
      const file = yield* withFile("opens-files");
      const first = yield* answering(file.id, file.open, "always");
      // A copy is the same file, whatever it is called.
      const two = yield* say(
        file.id,
        file.sops(`cp secrets/prod.yaml other.yaml; ${SOPS} decrypt --extract '["password"]' other.yaml`),
      );
      const again = resultOf(two);
      const kept = yield* (yield* SaidByHand).list;
      const ref = file.ref;
      expect(first.ask).toMatchObject({
        _tag: "Approval",
        key: {
          ref,
          use: { _tag: "Opening", files: ["secrets/prod.yaml"], fileKey: expect.stringMatching(/^SHA256:/) },
        },
      });
      expect(first.result).toMatchObject({ isError: false });
      expect(first.result?.text).toContain(`password: ${"*".repeat(PASSWORD.length)}`);
      expect(first.result?.text).toContain("port: 5432");
      expect(again?.text.trim()).toBe("*".repeat(PASSWORD.length));
      // For good it is allowed by the key that the file has, and not by a name that any file can be given.
      expect(
        kept.flatMap(({ thing }) => (thing._tag === "Credential" && thing.ref === ref ? [thing.place] : [])),
      ).toEqual([expect.stringMatching(/^sops\/SHA256:[\w+/]{43}$/)]);
    }),
  );

  it.effect.skipIf(!hasSops)("says where it has not found the file", () =>
    Effect.gen(function* () {
      const file = yield* withFile("unknown-file");
      yield* say(file.id, file.sops("gzip secrets/prod.yaml"));
      const command = `gunzip -c secrets/prod.yaml.gz | ${SOPS} decrypt --input-type yaml --output-type yaml /dev/stdin`;
      const ask = (yield* answering(file.id, file.sops(command), { _tag: "Declined", note: "Which one is it?" })).ask;
      expect(ask).toMatchObject({ key: { use: { _tag: "Opening", files: [] } } });
    }),
  );

  it.effect.skipIf(!hasSops)("opens nothing after a no, and tells the agent whose it was", () =>
    Effect.gen(function* () {
      const file = yield* withFile("declined-file");
      const { result } = yield* answering(file.id, file.open, { _tag: "Declined", note: "Take the staging one" });
      const text = result?.text;
      expect(text).toContain("The person declined this");
      expect(text).toContain("Take the staging one");
      expect(text).not.toContain("port: 5432");
    }),
  );

  it.effect.skipIf(!hasSops)("goes by the switch of the zone without asking", () =>
    Effect.gen(function* () {
      const yes = yield* withFile("always-opens", "allow");
      const no = yield* withFile("never-opens", "never");
      const allowed = resultOf(yield* say(yes.id, yes.open));
      const denied = resultOf(yield* say(no.id, no.open));
      expect(allowed?.text).toContain("port: 5432");
      expect(denied).toMatchObject({ isError: true });
      expect(denied?.text).toContain("settings do not allow this");
      expect(denied?.text).not.toContain("port: 5432");
    }),
  );
});

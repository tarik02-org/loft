// @module-tag database
import { NOT_SIGNED } from "@loft/domain/CommitSettings";
import type { Word } from "@loft/domain/Permission";
import { OWN_STORE } from "@loft/domain/Credential";
import type { Answer } from "@loft/domain/Request";
import type { Settings } from "@loft/domain/Settings";
import type { ZoneId } from "@loft/domain/Zone";
import { onlyIn } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { Requests } from "../src/access/Requests.ts";
import { CredentialUses } from "../src/credentials/CredentialUses.ts";
import { makeKeychain } from "../src/keychain/keychain.ts";
import { askedFor, environment, say, settled, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, resultOf } from "./support/plain.ts";
import { saveZone } from "./support/saidSettings.ts";
import { projectIn } from "./support/threads.ts";
import { ofKey, zoneSays } from "./support/policies.ts";

const NAME = "Mira Lind";
const EMAIL = "mira@harbour.example";

const newKey = Effect.fnUntraced(function* (name: string, zoneId: ZoneId) {
  const keychain = yield* makeKeychain();
  const ref = yield* keychain.create({
    store: OWN_STORE,
    name,
    description: "",
    zones: onlyIn(zoneId),
    value: { _tag: "NewSsh" },
  });
  return { ref, publicKey: yield* keychain.publicKey(ref) };
});

/** A zone whose commits are signed with a key of its own, and an environment in it. */
const signingZone = Effect.fnUntraced(function* (name: string, commits?: Word) {
  const { id, name: zoneName } = yield* zone;
  const key = yield* newKey(name, id);
  const settings: Settings = { commits: { name: NAME, email: EMAIL, key: key.ref } };
  yield* saveZone(id, { name: zoneName, settings });
  yield* commits === undefined ? Effect.void : zoneSays(id, ofKey(key.ref, "commits", commits));
  return { id, key, env: yield* environment(id) };
});

/** Says of the last commit whether it is signed by this key, and whose it is. */
const look = (publicKey: string) =>
  `echo '${EMAIL} ${publicKey}' > "$PWD/allowed"; git -c gpg.ssh.allowedSignersFile="$PWD/allowed" log -1 --format='%G? %an <%ae>'`;
const commit = (cwd: string, publicKey: string, { file = "one", after = "" } = {}) =>
  call("bash", {
    cwd,
    command: `git init -q . && echo ${file} > ${file} && git add ${file} && git commit -qm ${file} && ${look(publicKey)}\n${after}`,
  });

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("signs commits and tags with the key of the zone, and leaves all else of Git as it is", () =>
    Effect.gen(function* () {
      const { key, env } = yield* signingZone("of-the-zone");
      const after = [
        `git tag -m first v1 && git -c gpg.ssh.allowedSignersFile="$PWD/allowed" tag -v v1 2>&1 | grep -o 'Good "git" signature'`,
        `echo "config: $(git config --local --list | grep -c -E 'gpg|user')"`,
        `echo "agent: \${SSH_AUTH_SOCK-none}"`,
        // Its agent is for commits alone, also for who looks for it.
        `folder=$(dirname "$(git config user.signingKey)")`,
        `SSH_AUTH_SOCK=$folder/agent.sock ssh-keygen -q -Y sign -n file -f "$folder/key.pub" one 2>/dev/null || echo "no files"`,
      ].join("\n");
      const { id } = yield* thread([env]);
      const other = yield* environment((yield* zone).id);
      const { id: elsewhere } = yield* thread([other]);
      const text = resultOf(yield* say(id, commit(env.cwd, key.publicKey, { after })))?.text;
      const plain = resultOf(
        yield* say(elsewhere, call("bash", { command: `echo "agent: \${SSH_AUTH_SOCK-none}"` })),
      )?.text;
      const uses = (yield* (yield* CredentialUses).all).get(key.ref);
      expect(text?.trim().split("\n")).toEqual([
        `G ${NAME} <${EMAIL}>`,
        'Good "git" signature',
        "config: 0",
        // As it is where nobody has said anything of commits.
        plain?.trim(),
        "no files",
      ]);
      expect(uses?.map(({ by, count }) => [by, count])).toEqual([["commits", 2]]);
    }),
  );

  it.effect("signs with the key that has come in the place of another one from the next command on", () =>
    Effect.gen(function* () {
      const { id: zoneId, key, env } = yield* signingZone("replaced");
      const { id } = yield* thread([env]);
      const committed = Effect.fnUntraced(function* (publicKey: string, file: string) {
        return resultOf(yield* say(id, commit(env.cwd, publicKey, { file })))?.text.trim();
      });
      const before = yield* committed(key.publicKey, "before");
      const keychain = yield* makeKeychain();
      yield* keychain.update(key.ref, { description: "", zones: onlyIn(zoneId), value: { _tag: "NewSsh" } });
      const signed = [before, yield* committed(yield* keychain.publicKey(key.ref), "after")];
      expect(signed).toEqual([`G ${NAME} <${EMAIL}>`, `G ${NAME} <${EMAIL}>`]);
    }),
  );

  it.effect("goes by what a project says of its own commits, with keys of its zone alone", () =>
    Effect.gen(function* () {
      const { id: zoneId, env } = yield* signingZone("of-most");
      const second = yield* newKey("of-one-project", zoneId);
      const foreign = yield* newKey("of-another-zone", (yield* zone).id);
      const committed = Effect.fnUntraced(function* (key: string, file: string) {
        const project = yield* projectIn(zoneId, { name: file, settings: { commits: { key } } });
        const { id } = yield* thread([env], project.id);
        return resultOf(yield* say(id, commit(env.cwd, second.publicKey, { file })))?.text.trim();
      });
      const another = yield* committed(second.ref, "another");
      const none = yield* committed(NOT_SIGNED, "none");
      const stranger = yield* committed(foreign.ref, "stranger");
      expect(another).toBe(`G ${NAME} <${EMAIL}>`);
      // Whose they are is still as the zone says.
      expect(none).toBe(`N ${NAME} <${EMAIL}>`);
      expect(stranger).toBe(`N ${NAME} <${EMAIL}>`);
    }),
  );

  it.effect("does not sign where the zone has turned that off for the key", () =>
    Effect.gen(function* () {
      const { key, env } = yield* signingZone("turned-off", "never");
      const { id } = yield* thread([env]);
      const text = resultOf(yield* say(id, commit(env.cwd, key.publicKey)))?.text.trim();
      expect(text).toBe(`N ${NAME} <${EMAIL}>`);
    }),
  );

  it.effect("asks for each command where the zone says so, and makes no commit after a no", () =>
    Effect.gen(function* () {
      const { key, env } = yield* signingZone("asked-for", "ask");
      const answered = Effect.fnUntraced(function* (file: string, answer: Answer) {
        const { id } = yield* thread([env]);
        const before = (yield* settled(id, 0)).at(-1)?.position ?? 0;
        const { id: requestId, ask } = yield* askedFor(
          id,
          commit(env.cwd, key.publicKey, { file, after: "git log --format='there is %s'" }),
        );
        yield* (yield* Requests).answer(requestId, answer);
        return { ask, text: resultOf(yield* settled(id, before))?.text };
      });
      const yes = yield* answered("yes", { _tag: "Approved" });
      const no = yield* answered("no", { _tag: "Declined", note: "Not yet" });
      const asks = [yes.ask, no.ask];
      const allowed = yes.text;
      const declined = no.text;
      for (const ask of asks) {
        expect(ask).toMatchObject({ _tag: "Approval", key: { use: { _tag: "Signature", namespace: "git", via: [] } } });
      }
      expect(allowed?.trim().split("\n")).toEqual([`G ${NAME} <${EMAIL}>`, "there is yes"]);
      expect(declined).toContain("Not yet");
      // Only the one from before.
      expect(declined?.match(/^there is .*$/gm)).toEqual(["there is yes"]);
    }),
  );
});

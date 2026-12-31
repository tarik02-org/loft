// @module-tag database
import { OWN_STORE } from "@loft/domain/Credential";
import type { Answer } from "@loft/domain/Request";
import type { ThreadId } from "@loft/domain/Thread";
import { waitUntil } from "@loft/domain/testing/waiting";
import { programHere } from "@loft/domain/testing/programHere";
import { onlyIn } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { expect, layer } from "@effect/vitest";

import { SaidByHand } from "../src/access/SaidByHand.ts";
import { Requests } from "../src/access/Requests.ts";
import { CredentialUses } from "../src/credentials/CredentialUses.ts";
import { makeKeychain } from "../src/keychain/keychain.ts";
import { DataDirectory } from "../src/site/DataDirectory.ts";
import { environment, say, settled, start, thread, zone } from "./support/loft/acting.ts";
import { approved } from "./support/longer.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { forFile } from "./support/forFile.ts";
import { call, resultOf } from "./support/plain.ts";

const SSHD = "/usr/sbin/sshd";
const hasSshd = (await forFile(programHere(SSHD))) !== undefined;

/** A machine with two SSH servers, a stored key that both let in, and nobody who has allowed it anything. */
const servers = Effect.fnUntraced(function* (name: string) {
  const fs = yield* FileSystem.FileSystem;
  const { id: zoneId } = yield* zone;
  const env = yield* environment(zoneId);
  const ref = yield* (yield* makeKeychain()).create({
    store: OWN_STORE,
    name,
    description: "",
    zones: onlyIn(zoneId),
    value: { _tag: "NewSsh" },
  });
  const { cwd } = env;
  yield* fs.writeFileString(`${cwd}/authorized`, `${yield* (yield* makeKeychain()).publicKey(ref)}\n`);
  const { id: helper } = yield* thread([env]);
  const ports = [0, 1].map((index) => 20_000 + index * 6000 + Math.floor(Math.random() * 6000));
  for (const [index, port] of ports.entries()) {
    const config = [
      `Port ${port}`,
      "ListenAddress 127.0.0.1",
      `HostKey ${cwd}/host${index}`,
      `AuthorizedKeysFile ${cwd}/authorized`,
      `PidFile ${cwd}/pid${index}`,
      "StrictModes no",
      "UsePAM no",
      "PasswordAuthentication no",
      "KbdInteractiveAuthentication no",
    ];
    yield* fs.writeFileString(`${cwd}/config${index}`, config.join("\n"));
    yield* say(
      helper,
      call("bash", {
        cwd,
        command: `ssh-keygen -q -t ed25519 -N "" -f host${index}; ${SSHD} -f ${cwd}/config${index} -E ${cwd}/log; while [ ! -s pid${index} ]; do sleep 0.05; done`,
      }),
    );
  }
  const { id } = yield* thread([env]);
  const signIn = (index: number) =>
    call("bash", {
      cwd,
      credentials: { KEY: ref },
      command: `echo "$KEY" > key.pub; chmod 600 key.pub; ssh -n -F /dev/null -p ${ports[index]} -o IdentityFile=key.pub -o IdentitiesOnly=yes -o UserKnownHostsFile=known -o GlobalKnownHostsFile=/dev/null -o StrictHostKeyChecking=accept-new -o BatchMode=yes "$(whoami)@127.0.0.1" echo came in`,
    });
  return {
    id,
    env,
    ref,
    signIn,
    hostKey: (index: number) => Effect.map(fs.readFileString(`${cwd}/host${index}.pub`), (text) => text.trim()),
    stop: say(helper, call("bash", { cwd, command: "kill $(cat pid0) $(cat pid1)" })),
  };
});

/** What a thread asks, once it does. */
const asked = Effect.fnUntraced(function* (id: ThreadId, count = 1) {
  const all = yield* (yield* Requests)
    .ofThread(id)
    .pipe(waitUntil(`request ${count} of thread ${id}`, ({ length }) => length >= count));
  return yield* Effect.fromNullishOr(all.at(-1));
});
/** Runs a command whose key somebody is asked about, and answers. */
const answering = Effect.fnUntraced(function* (id: ThreadId, text: string, answer: Answer | "always", count = 1) {
  const before = yield* settledAt(id);
  yield* start(id, text);
  const request = yield* asked(id, count);
  yield* (yield* Requests).answer(request.id, answer === "always" ? yield* approved(request) : answer);
  return { ask: request.ask, result: resultOf(yield* settled(id, before)) };
});
const settledAt = Effect.fnUntraced(function* (id: ThreadId) {
  return (yield* settled(id, 0)).at(-1)?.position ?? 0;
});

// What is asked for which use is in `keysAsked.test.ts`. Here is what `ssh` and an agent for its keys tell of a host.
layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect.skipIf(!hasSshd)(
    "asks by the host that a command signs in to, and holds an answer for that host alone",
    () =>
      Effect.gen(function* () {
        const { id, ref, signIn, hostKey, stop } = yield* servers("by-host");
        const known = `${(yield* DataDirectory).path}/git_known_hosts`;
        const fs = yield* FileSystem.FileSystem;
        yield* fs.writeFileString(known, `forge.example ${yield* hostKey(1)}\n`);
        const first = yield* answering(id, signIn(0), "always");
        const again = resultOf(yield* say(id, signIn(0)));
        const other = yield* answering(id, signIn(1), { _tag: "Declined", note: "Not there" }, 2);
        yield* fs.remove(known);
        yield* stop;
        const kept = (yield* (yield* SaidByHand).list).flatMap(({ thing }) =>
          thing._tag === "Credential" && thing.ref === ref ? [thing.place] : [],
        );
        const uses = (yield* (yield* CredentialUses).all).get(ref);
        expect(first.ask).toMatchObject({
          _tag: "Approval",
          action: { kind: "credential.use" },
          // Nobody has told Loft of this host, so it is not called as the command calls it.
          key: { use: { _tag: "SignIn", host: null, hostKey: expect.stringMatching(/^SHA256:/), via: [] } },
        });
        // For good it is allowed by what the host has proven, and not by the address that the command gave.
        expect(kept).toEqual([expect.stringMatching(/^[^@:]+@SHA256:[\w+/]{43}$/)]);
        expect(first.result?.text).toContain("came in");
        expect(again?.text).toContain("came in");
        // This one it has by a name.
        expect(other.ask).toMatchObject({ key: { use: { host: "forge.example" } } });
        expect(other.result).toMatchObject({ isError: true });
        expect(other.result?.text).toContain("The person declined this");
        expect(other.result?.text).toContain("Not there");
        // What was signed, and not that a command had the key.
        expect(uses?.map(({ at, count }) => [at.includes("@SHA256:"), count])).toEqual([[true, 2]]);
      }),
  );
});

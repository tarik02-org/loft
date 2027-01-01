import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { expect, layer } from "@effect/vitest";

import { givenOf } from "../src/credentials/given.ts";
import { storedHere } from "./support/kits/sshHere.ts";
import { agentHere, localHere, TerminalsHere } from "./support/kits/terminalsHere.ts";

const KINDS = { RSA: "rsa -b 2048", P256: "ecdsa -b 256", P384: "ecdsa -b 384", P521: "ecdsa -b 521", ED: "ed25519" };

layer(TerminalsHere, { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("signs with keys people bring, several at once, and refuses one with a passphrase", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const env = yield* localHere;
      const { cwd } = env;
      const { run } = yield* agentHere();
      const bring = Effect.fnUntraced(function* (name: string) {
        const privateKey = yield* fs.readFileString(`${cwd}/made/${name}`);
        return yield* storedHere(`brought-${name.toLowerCase()}`, { _tag: "Ssh", privateKey });
      });
      const make = [
        "mkdir made",
        ...Object.entries(KINDS).map(([name, type]) => `ssh-keygen -q -N "" -C mine -t ${type} -f made/${name}`),
        "ssh-keygen -q -N words -t ed25519 -f made/locked",
      ].join("\n");
      yield* run(env, make, { cwd });
      const keys = yield* Effect.forEach(Object.keys(KINDS), (name) =>
        Effect.flatMap(bring(name), ({ ref, value }) =>
          value._tag === "Ssh" ? Effect.succeed({ name, ref, value }) : Effect.die(new Error("It is no key of SSH")),
        ),
      );
      // Only the public halves are beside what is signed, so the agent has to do it.
      const command = Object.keys(KINDS)
        .map((name) =>
          [
            `echo "$${name}" > ${name}.pub; cmp ${name}.pub made/${name}.pub; echo text > ${name}.txt`,
            `ssh-keygen -q -Y sign -n file -f ${name}.pub ${name}.txt`,
            `ssh-keygen -Y check-novalidate -n file -s ${name}.txt.sig < ${name}.txt`,
          ].join("\n"),
        )
        .join("\n");
      const result = yield* run(env, command, { cwd, given: givenOf(keys) });
      const locked = yield* Effect.flip(bring("locked"));
      expect(result.text.match(/Good "file" signature with \S+ key/g)).toEqual(
        ["RSA", "ECDSA", "ECDSA", "ECDSA", "ED25519"].map((name) => `Good "file" signature with ${name} key`),
      );
      expect(locked).toMatchObject({ reason: { _tag: "Invalid" } });
      expect(locked.message).toContain("passphrase");
    }),
  );
});

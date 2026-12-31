import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { NAMESPACES, signedPlugin } from "@loft/domain/Signed";
import * as SshSignature from "@loft/utils/SshSignature";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as Zip from "effect/encoding/Zip";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { signPlugin } from "./signPlugin.ts";

it.live("signs a file with a key, and once more with another one that only the SSH agent has", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const folder = yield* fs.makeTempDirectoryScoped();
    const file = `${folder}/tides-1.0.0.loft`;
    const run = (...[program, ...args]: readonly [string, ...ReadonlyArray<string>]) =>
      spawner.string(ChildProcess.make(program, args, { extendEnv: true }));
    const madeKey = Effect.fnUntraced(function* (name: string) {
      yield* run("ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-C", "", "-f", `${folder}/${name}`);
      return (yield* fs.readFileString(`${folder}/${name}.pub`)).trim();
    });
    const signerNow = Effect.gen(function* () {
      const { unsigned, signature = "" } = signedPlugin(yield* fs.readFile(file));
      return { unsigned, by: yield* SshSignature.signer(unsigned, signature, NAMESPACES.plugin) };
    });
    const plugin = yield* Stream.make(Zip.file("plugin.json", new TextEncoder().encode("{}"))).pipe(
      Stream.pipeThroughChannel(Zip.encode()),
      Stream.mkUint8Array,
    );
    yield* fs.writeFile(file, plugin);
    const [first, second] = [yield* madeKey("first"), yield* madeKey("second")];

    expect(yield* signPlugin(file, `${folder}/first`)).toBe(yield* SshSignature.fingerprint(first));
    expect(yield* signerNow).toEqual({ unsigned: plugin, by: first });

    // As a command has it that Loft gives a key to: the public half in a variable, and an agent.
    const main = new URL("main.ts", import.meta.url).pathname;
    yield* run(
      "ssh-agent",
      "sh",
      "-c",
      `ssh-add -q "$0/second" && rm "$0/second" && node "$1" sign "$2" --key "$(cat "$0/second.pub")"`,
      folder,
      main,
      file,
    );
    expect(yield* signerNow).toEqual({ unsigned: plugin, by: second });
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(NodeServices.layer, NodeCrypto.layer))),
);

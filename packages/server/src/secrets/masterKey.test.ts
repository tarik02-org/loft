import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, layer } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Base64 from "effect/encoding/Base64";

import { DataDirectory } from "../site/DataDirectory.ts";
import { OWN_TLS_PLACE } from "./places.ts";
import { KeyUnavailable, SystemKey, systemKey } from "./systemKey.ts";
import { makeSecrets } from "./SecretsLive.ts";

const reply = (text: string | undefined) => {
  const stdout = Stream.succeed(new TextEncoder().encode(text));
  const code = ChildProcessSpawner.ExitCode(text === undefined ? 1 : 0);
  return ChildProcessSpawner.makeHandle({
    pid: ChildProcessSpawner.ProcessId(1),
    exitCode: Effect.succeed(code),
    exitStatus: Effect.succeed({ _tag: "Exited", code }),
    isRunning: Effect.succeed(false),
    kill: () => Effect.void,
    stdin: Sink.drain,
    stdout,
    stderr: Stream.empty,
    all: stdout,
    getInputFd: () => Sink.drain,
    getOutputFd: () => Stream.empty,
    unref: Effect.succeed(Effect.void),
  });
};

const computer = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* fs.makeTempDirectoryScoped();
  const file = `${path}/secrets.key`;
  const start = (local: boolean) =>
    makeSecrets().pipe(
      Effect.provideService(DataDirectory, { path }),
      Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(local ? { LOFT_SERVICE_DIR: path } : {}))),
    );
  return { fs, file, start };
});

layer(Layer.merge(NodeServices.layer, NodeCrypto.layer))((it) => {
  for (const system of ["macos", "linux", "windows"] as const) {
    it.effect(`moves the same key into ${system} protection and still opens the TLS key after restart`, () =>
      Effect.gen(function* () {
        const { fs, file, start } = yield* computer;
        const before = yield* start(false);
        const sealed = yield* before.seal(Redacted.make("private"), OWN_TLS_PLACE);
        const original = yield* fs.readFile(file);
        expect(original.length).toBe(32);
        const encoded = Base64.encode(original);
        const kept = new Map<string, string>();
        const spawner = ChildProcessSpawner.make((cmd) =>
          Effect.gen(function* () {
            if (cmd._tag !== "StandardCommand") {
              return yield* Effect.die("Unexpected pipeline");
            }
            const { command: program, options, args: words } = cmd;
            const args = words.map(String);
            const input = Stream.isStream(options.stdin)
              ? yield* Stream.mkString(Stream.decodeText(options.stdin))
              : "";
            expect(options.stderr).toBe("ignore");
            expect(args.join(" ").includes(encoded)).toBe(false);
            if (program.endsWith("powershell.exe")) {
              expect(args.at(-1)).toContain("::CurrentUser");
              if (args.at(-1)?.includes("::Protect(")) {
                kept.set("protected", input);
                return reply("protected");
              }
              return reply(kept.get(input));
            }
            if (program === "/usr/bin/security") {
              const command = /-a (\S+) -w (\S+)/.exec(input);
              if (command !== null) {
                kept.set(command[1] ?? "", command[2] ?? "");
                return reply("");
              }
              return reply(kept.get(args[args.indexOf("-a") + 1] ?? ""));
            }
            const id = args.at(-1) ?? "";
            if (args[0] === "store") {
              kept.set(id, input);
              return reply("");
            }
            return reply(kept.get(id));
          }),
        );
        const restart = start(true).pipe(
          Effect.provideService(SystemKey, systemKey(system)),
          Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
        );
        const local = yield* restart;
        const stored = yield* fs.readFile(file);
        expect(stored.length).toBeGreaterThan(32);
        expect(new TextDecoder().decode(stored).includes(encoded)).toBe(false);
        expect((yield* local.file).file).toBe("same");
        const again = yield* restart;
        expect(Redacted.value(yield* again.open(sealed, OWN_TLS_PLACE))).toBe("private");
        expect(kept.size).toBe(1);
        kept.clear();
        const missing = yield* Effect.flip(restart);
        expect(missing).toBeInstanceOf(KeyUnavailable);
        expect(missing.message).toContain("exited with 1");
        expect(yield* fs.readFile(file)).toEqual(stored);
      }),
    );
  }

  it.effect("keeps a private key file on headless Linux but never falls back after migration", () =>
    Effect.gen(function* () {
      const { fs, file, start } = yield* computer;
      const headless = start(true).pipe(
        Effect.provideService(SystemKey, {
          system: "linux",
          protect: () => new KeyUnavailable({ reason: "No keyring." }),
          recover: () => new KeyUnavailable({ reason: "No keyring." }),
        }),
      );
      const before = yield* headless;
      const credential = yield* before.seal(Redacted.make("private"), "credential");
      expect((yield* fs.stat(file)).mode & 0o777).toBe(0o600);
      const original = yield* fs.readFile(file);
      const broken = {
        system: "linux",
        protect: () => Effect.succeed("entry"),
        recover: () => Effect.succeed(Base64.encode(new Uint8Array(32))),
      } as const;
      const mismatch = yield* Effect.flip(Effect.provideService(start(true), SystemKey, broken));
      expect(mismatch.message).toContain("different key");
      expect(yield* fs.readFile(file)).toEqual(original);
      const available = { ...broken, recover: () => Effect.succeed(Base64.encode(original)) };
      const local = yield* Effect.provideService(start(true), SystemKey, available);
      expect(Redacted.value(yield* local.open(credential, "credential"))).toBe("private");
      expect(yield* Effect.flip(headless)).toBeInstanceOf(KeyUnavailable);
      expect((yield* local.file).file).toBe("same");
    }),
  );
});

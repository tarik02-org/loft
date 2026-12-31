import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, layer } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Base64 from "effect/encoding/Base64";

import { DataDirectory } from "../site/DataDirectory.ts";
import { OWN_TLS_PLACE } from "./places.ts";
import { KeyUnavailable, SystemKey, systemKey } from "./systemKey.ts";
import { makeSecrets } from "./SecretsLive.ts";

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
        const store = systemKey(system, (program, args, input) => {
          expect(args.join(" ").includes(encoded)).toBe(false);
          if (program.endsWith("powershell.exe")) {
            expect(args.at(-1)).toContain("::CurrentUser");
            if (args.at(-1)?.includes("::Protect(")) {
              kept.set("protected", input ?? "");
              return Effect.succeed("protected");
            }
            return Effect.succeed(kept.get(input ?? "") ?? "");
          }
          if (program === "/usr/bin/security") {
            const command = /-a (\S+) -w (\S+)/.exec(input ?? "");
            if (command !== null) {
              kept.set(command[1] ?? "", command[2] ?? "");
              return Effect.succeed("");
            }
            return Effect.succeed(kept.get(args[args.indexOf("-a") + 1] ?? "") ?? "");
          }
          const id = args.at(-1) ?? "";
          if (args[0] === "store") {
            kept.set(id, input ?? "");
            return Effect.succeed("");
          }
          return Effect.succeed(kept.get(id) ?? "");
        });
        const restart = start(true).pipe(Effect.provideService(SystemKey, store));
        const local = yield* restart;
        const stored = yield* fs.readFile(file);
        expect(stored.length).toBeGreaterThan(32);
        expect(new TextDecoder().decode(stored).includes(encoded)).toBe(false);
        expect((yield* local.file).file).toBe("same");
        const again = yield* restart;
        expect(Redacted.value(yield* again.open(sealed, OWN_TLS_PLACE))).toBe("private");
        expect(kept.size).toBe(1);
        kept.clear();
        expect(yield* Effect.flip(restart)).toBeInstanceOf(KeyUnavailable);
        expect(yield* fs.readFile(file)).toEqual(stored);
      }),
    );
  }

  it.effect("keeps a private key file on headless Linux but never falls back after migration", () =>
    Effect.gen(function* () {
      const { fs, file, start } = yield* computer;
      const headless = start(true).pipe(
        Effect.provideService(
          SystemKey,
          systemKey("linux", () => new KeyUnavailable()),
        ),
      );
      const before = yield* headless;
      const credential = yield* before.seal(Redacted.make("private"), "credential");
      expect((yield* fs.stat(file)).mode & 0o777).toBe(0o600);
      const original = yield* fs.readFile(file);
      const broken = systemKey("linux", () => Effect.succeed(Base64.encode(new Uint8Array(32))));
      expect(yield* Effect.flip(Effect.provideService(start(true), SystemKey, broken))).toBeInstanceOf(KeyUnavailable);
      expect(yield* fs.readFile(file)).toEqual(original);
      const available = systemKey("linux", () => Effect.succeed(Base64.encode(original)));
      const local = yield* Effect.provideService(start(true), SystemKey, available);
      expect(Redacted.value(yield* local.open(credential, "credential"))).toBe("private");
      expect(yield* Effect.flip(headless)).toBeInstanceOf(KeyUnavailable);
      expect((yield* local.file).file).toBe("same");
    }),
  );
});

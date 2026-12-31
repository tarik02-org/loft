import * as NodeServices from "@effect/platform-node/NodeServices";
import { Addresses } from "@loft/plugin/server/Addresses";
import { Folder } from "@loft/plugin/server/Folder";
import { expect, it } from "@effect/vitest";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Zip from "effect/encoding/Zip";
import * as FileSystem from "effect/FileSystem";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import { makeProgram, VERSION } from "./Program.ts";

const PLATFORM = "linux-x64";
const PROGRAM = `#!/bin/sh\necho ${"opens vaults ".repeat(10_000)}\n`;
const archive = Stream.make(Zip.file("bw", PROGRAM)).pipe(
  Stream.pipeThroughChannel(Zip.encode()),
  Stream.mkUint8Array,
  Effect.map((bytes) => new Uint8Array(bytes)),
);

/** A folder of the plugin, and releases that give these bytes, one answer after the other. */
const withReleases = Effect.fnUntraced(function* (...answers: ReadonlyArray<Uint8Array<ArrayBuffer> | number>) {
  const fs = yield* FileSystem.FileSystem;
  const folder = yield* fs.makeTempDirectoryScoped();
  const asked: Array<string> = [];
  const set: { address: string | undefined } = { address: undefined };
  const http = HttpClient.make((request, url) =>
    Effect.sync(() => {
      const answer = answers[asked.length] ?? 500;
      asked.push(url.href);
      return HttpClientResponse.fromWeb(
        request,
        typeof answer === "number" ? new Response(null, { status: answer }) : new Response(answer),
      );
    }),
  );
  const sha256 = yield* (yield* Digest.Digest).digestHex(Digest.sha256, yield* archive);
  /** As a server starts it on this folder. */
  const start = makeProgram({ platform: PLATFORM, builds: { [PLATFORM]: { name: "linux", sha256 } } }).pipe(
    Effect.provideService(HttpClient.HttpClient, http),
    Effect.provideService(Folder, { path: Effect.succeed(folder) }),
    Effect.provideService(Addresses, { get: () => Effect.sync(() => set.address) }),
  );
  return { fs, folder, asked, set, start };
});
const services = Layer.merge(NodeServices.layer, Digest.layerWebCrypto);
const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope | Layer.Success<typeof services>>) =>
  effect.pipe(Effect.scoped, Effect.provide(services));
const BELOW = `cli-v${VERSION}/bw-oss-linux-${VERSION}.zip`;

it.live("gets the program once for all who ask, able to run, and has it after a restart", () =>
  run(
    Effect.gen(function* () {
      const { fs, asked, start } = yield* withReleases(yield* archive);
      const { path } = yield* start;
      const [first, ...others] = yield* Effect.all([path, path, path], { concurrency: "unbounded" });
      expect(others).toEqual([first, first]);
      expect(yield* fs.readFileString(first)).toBe(PROGRAM);
      expect((yield* fs.stat(first)).mode & 0o111).not.toBe(0);
      expect(yield* (yield* start).path).toBe(first);
      expect(asked).toEqual([`https://github.com/bitwarden/clients/releases/download/${BELOW}`]);
    }),
  ),
);

it.live("keeps nothing that is another program, says which address did not give it, and asks another one at once", () =>
  run(
    Effect.gen(function* () {
      const { asked, set, start } = yield* withReleases(new TextEncoder().encode("another"), 404, yield* archive);
      const { path } = yield* start;
      expect(yield* Effect.flip(path)).toMatchObject({ detail: expect.stringContaining("The download isn't") });
      set.address = "https://mirror.example/bitwarden/";
      expect(yield* Effect.flip(path)).toMatchObject({
        detail: expect.stringContaining(`https://mirror.example/bitwarden/${BELOW} answered 404`),
      });
      yield* path;
      expect(asked.at(-1)).toBe(`https://mirror.example/bitwarden/${BELOW}`);
    }),
  ),
);

it.live("goes on with the program that an older Loft has got, and asks nobody", () =>
  run(
    Effect.gen(function* () {
      const { fs, folder, asked, start } = yield* withReleases();
      yield* fs.writeFileString(`${folder}/bw-${VERSION}`, PROGRAM, { mode: 0o755 });
      const file = yield* (yield* start).path;
      expect(yield* fs.readFileString(file)).toBe(PROGRAM);
      expect((yield* fs.stat(file)).mode & 0o111).not.toBe(0);
      expect(asked).toEqual([]);
      expect(yield* fs.readDirectory(folder)).toEqual(["program"]);
    }),
  ),
);

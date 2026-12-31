import { waitUntil } from "@loft/domain/testing/waiting";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Clock from "effect/Clock";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Tar from "effect/encoding/Tar";
import * as FileSystem from "effect/FileSystem";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { expect, it } from "@effect/vitest";

import { BUILDS, VERSION } from "../src/server/builds.ts";
import { makeProgram } from "../src/server/program.ts";

const PLATFORM = "linux-x64";
const PROGRAM = `#!/bin/sh\necho ${"works ".repeat(20_000)}\n`;
const NAME = `claude-agent-sdk-${PLATFORM}`;
const ADDRESS = `https://registry.example/@anthropic-ai/${NAME}/-/${NAME}-${VERSION}.tgz`;

/** As npm packs it. */
const archive = Effect.gen(function* () {
  const entries = [Tar.file("package/package.json", "{}"), Tar.file("package/claude", PROGRAM, { mode: 0o755 })];
  const packed = yield* Stream.fromIterable(entries).pipe(
    Stream.pipeThroughChannel(Tar.encode()),
    Stream.map((bytes) => new Uint8Array(bytes)),
    Stream.toReadableStreamEffect(),
  );
  const whole = yield* Effect.promise(() =>
    new Response(packed.pipeThrough(new CompressionStream("gzip"))).arrayBuffer(),
  );
  return new Uint8Array(whole);
});

/** A registry that gives these bytes, one answer after the other, and a folder of the plugin. */
const withRegistry = Effect.fnUntraced(function* (...answers: ReadonlyArray<Uint8Array<ArrayBuffer> | number>) {
  const fs = yield* FileSystem.FileSystem;
  const folder = yield* fs.makeTempDirectoryScoped();
  const asked: Array<string> = [];
  const http = HttpClient.make((request, url) =>
    Effect.sync(() => {
      const answer = answers[asked.length] ?? 500;
      asked.push(url.href);
      return HttpClientResponse.fromWeb(
        request,
        typeof answer === "number"
          ? new Response(null, { status: answer })
          : new Response(answer, { headers: { "content-length": `${answer.length}` } }),
      );
    }),
  );
  const sum = yield* (yield* Digest.Digest).digest(Digest.sha512, yield* archive);
  const program = yield* makeProgram({
    folder,
    registry: Effect.succeed("https://registry.example/"),
    platform: PLATFORM,
    builds: { [PLATFORM]: `sha512-${Base64.encode(sum)}` },
  }).pipe(Effect.provideService(HttpClient.HttpClient, http));
  const versions = `${folder}/program`;
  const names = fs.readDirectory(versions).pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
  return { ...program, asked, versions, names, fs };
});
const quietly = () => Effect.void;
const services = Layer.merge(NodeServices.layer, Digest.layerWebCrypto);
const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope | Layer.Success<typeof services>>) =>
  effect.pipe(Effect.scoped, Effect.provide(services));

it.live("gets the program of its version once, whole and able to run, and says how far it is", () =>
  Effect.gen(function* () {
    const seen = yield* run(
      Effect.gen(function* () {
        const { there, get, asked, names, fs } = yield* withRegistry(yield* archive);
        const parts: Array<number> = [];
        const before = yield* there;
        const path = yield* get((part) => Effect.sync(() => parts.push(part)));
        const { mode } = yield* fs.stat(path);
        return {
          before,
          isWhole: (yield* fs.readFileString(path)) === PROGRAM,
          mayRun: (mode & 0o111) !== 0,
          last: parts.at(-1),
          after: Option.contains(yield* there, path),
          asked,
          names: yield* names,
        };
      }),
    );
    expect(seen).toEqual({
      before: Option.none(),
      isWhole: true,
      mayRun: true,
      last: 1,
      after: true,
      asked: [ADDRESS],
      names: [`${VERSION}-${PLATFORM}`],
    });
  }),
);

it.live("keeps nothing of what is another program, is cut off, or was not given, and gets it the next time", () =>
  Effect.gen(function* () {
    const seen = yield* run(
      Effect.gen(function* () {
        const whole = yield* archive;
        const { there, get, names } = yield* withRegistry(
          new TextEncoder().encode("another program"),
          whole.slice(0, whole.length - 100),
          404,
          whole,
        );
        const failure = Effect.zipWith(Effect.flip(get(quietly)), names, ({ detail }, left) => ({ detail, left }));
        const failures = [yield* failure, yield* failure, yield* failure];
        yield* get(quietly);
        return { failures, isThere: Option.isSome(yield* there) };
      }),
    );
    const isOther = "The download isn't the program, or it's incomplete.";
    expect(seen.failures).toMatchObject([
      { detail: isOther, left: [] },
      { detail: isOther, left: [] },
      { detail: "https://registry.example/ answered 404 when it was asked for the program.", left: [] },
    ]);
    expect(seen.isThere).toBe(true);
  }),
);

it.live("deletes what no server has used for a day, and leaves what another one may run", () =>
  Effect.gen(function* () {
    const names = yield* run(
      Effect.gen(function* () {
        const { get, versions, names: left, fs } = yield* withRegistry(yield* archive);
        const now = (yield* Clock.currentTimeMillis) / 1000;
        for (const [name, hours] of [
          ["0.3.1-linux-x64", 25],
          ["new-abc", 25],
          ["0.3.2-linux-x64", 2],
        ] as const) {
          yield* fs.makeDirectory(`${versions}/${name}`, { recursive: true });
          yield* fs.writeFileString(`${versions}/${name}/claude`, "");
          yield* fs.utimes(`${versions}/${name}`, now - hours * 3600, now - hours * 3600);
        }
        yield* get(quietly);
        return yield* left.pipe(waitUntil("the old ones to be gone", (all) => all.length <= 2));
      }),
    );
    expect(new Set(names)).toEqual(new Set(["0.3.2-linux-x64", `${VERSION}-${PLATFORM}`]));
  }),
);

const Lock = /claude-agent-sdk-(?<name>[\w-]+)@(?<version>[\d.]+)':\n\s+resolution: \{integrity: (?<integrity>\S+?)\}/g;

it.live("is made for the programs that the lockfile has", () =>
  Effect.gen(function* () {
    const lock = yield* run(
      Effect.flatMap(FileSystem.FileSystem, (fs) =>
        fs.readFileString(new URL("../program/pnpm-lock.yaml", import.meta.url).pathname),
      ),
    );
    const found = [...lock.matchAll(Lock)].map(({ groups }) => groups ?? {});
    expect(Object.fromEntries(found.map(({ name, integrity }) => [name, integrity]))).toEqual(BUILDS);
    expect(new Set(found.map(({ version }) => version))).toEqual(new Set([VERSION]));
  }),
);

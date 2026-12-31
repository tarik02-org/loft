import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { PluginId } from "@loft/domain/Plugin";
import { fileOf } from "@loft/plugin-microsandbox/Runtime";
import { makeRuntimes } from "@loft/plugin-microsandbox/server/Runtimes";
import { Self } from "@loft/plugin/Self";
import { Addresses } from "@loft/plugin/server/Addresses";
import { Folder } from "@loft/plugin/server/Folder";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

// Loft gets `msb` and libkrunfw from microsandbox's releases, here made-up ones, and gives them to its servers.

const BYTES = new TextEncoder().encode("what runs the machines ".repeat(20_000));
const MIRROR = "https://mirror.example.com/microsandbox";
const Services = Layer.merge(NodeServices.layer, Digest.layerWebCrypto);

/** Releases at an address, and what this Loft has of them. */
const releasesAt = Effect.fnUntraced(function* (address: string) {
  const fs = yield* FileSystem.FileSystem;
  const sum = yield* (yield* Digest.Digest).digestHex(Digest.sha256, BYTES);
  const runtime = {
    version: "1.2.3",
    sha256: { "linux-x86_64": sum, "linux-aarch64": sum, "windows-x86_64": sum, "macos-aarch64": sum },
  };
  const path = yield* fs.makeTempDirectoryScoped({ prefix: "loft-plugin-" });
  const asked: Array<string> = [];
  const now = { address, content: BYTES };
  const Around = Layer.mergeAll(
    Layer.succeed(Self, { id: PluginId.make("microsandbox"), name: "microsandbox", tell: () => Effect.void }),
    Layer.succeed(Addresses, { get: () => Effect.sync(() => now.address) }),
    Layer.succeed(Folder, { path: Effect.succeed(path) }),
    Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((request, url) =>
        Effect.sync(() => {
          asked.push(url.href);
          const isThere = url.href.startsWith(`${MIRROR}/`);
          return HttpClientResponse.fromWeb(
            request,
            isThere ? new Response(now.content) : new Response("", { status: 404 }),
          );
        }),
      ),
    ),
  );
  const runtimes = yield* Effect.provide(makeRuntimes(runtime), Around);
  return {
    asked,
    now,
    folder: `${path}/runtime`,
    troubleOf: runtimes.troubleOf,
    names: [
      fileOf(runtime, "linux-x86_64"),
      fileOf(runtime, "windows-x86_64"),
      fileOf(runtime, "macos-aarch64"),
    ] as const,
    /** What is in the file that is given out by a name; nothing if there is none. */
    get: Effect.fnUntraced(function* (name: string) {
      const file = yield* runtimes.file(name);
      return file === undefined ? undefined : yield* fs.readFileString(file);
    }),
  };
});

it.live("gets a release once, for the system that asks, and gives it to everybody", () =>
  Effect.gen(function* () {
    const { asked, folder, get, names } = yield* releasesAt(`${MIRROR}/`);
    const [name] = names;
    const all = yield* Effect.all([get(name), get(name), get(name)], { concurrency: "unbounded" });
    const text = new TextDecoder().decode(BYTES);
    expect(all.map((one) => one === text)).toEqual([true, true, true]);
    expect((yield* get(name)) === text).toBe(true);
    expect(asked).toEqual([`${MIRROR}/v1.2.3/microsandbox-linux-x86_64.tar.gz`]);
    expect(yield* get("microsandbox-1.2.2-linux-x86_64.tar.gz")).toBeUndefined();
    expect(yield* (yield* FileSystem.FileSystem).readDirectory(folder)).toEqual(["1.2.3-linux-x86_64"]);
  }).pipe(Effect.scoped, Effect.provide(Services)),
);

it.live("asks for the release for a Mac by the name that microsandbox gives it", () =>
  Effect.gen(function* () {
    const { asked, get, names } = yield* releasesAt(MIRROR);
    yield* get(names[2]);
    expect(asked).toEqual([`${MIRROR}/v1.2.3/microsandbox-darwin-aarch64.tar.gz`]);
  }).pipe(Effect.scoped, Effect.provide(Services)),
);

it.live(
  "gives nothing that a mirror has in its place, says no address to strangers, and takes another one at once",
  () =>
    Effect.gen(function* () {
      const { get, names, now, troubleOf } = yield* releasesAt(MIRROR);
      const [, name] = names;
      now.content = new TextEncoder().encode("something else");
      const refused = yield* Effect.flip(get(name));
      expect(refused).toMatchObject({ detail: expect.stringContaining("This Loft cannot get microsandbox") });
      expect(refused.message).not.toContain("example.com");
      expect(troubleOf("windows-x86_64")).toContain("isn't the release 1.2.3");
      expect(troubleOf("linux-x86_64")).toBeUndefined();
      now.content = BYTES;
      now.address = "https://elsewhere.example.com";
      yield* Effect.flip(get(name));
      expect(troubleOf("windows-x86_64")).toContain("https://elsewhere.example.com/");
      now.address = MIRROR;
      expect((yield* get(name))?.length).toBe(BYTES.length);
      expect(troubleOf("windows-x86_64")).toBeUndefined();
    }).pipe(Effect.scoped, Effect.provide(Services)),
);

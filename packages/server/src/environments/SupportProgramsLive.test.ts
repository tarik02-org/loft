import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, layer } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";

import { SetupFailed } from "@loft/plugin/server/Setup";

import { DataDirectory } from "../site/DataDirectory.ts";
import { Support } from "../site/Support.ts";
import { ReleaseAddress } from "./ReleaseAddress.ts";
import { makeSupportPrograms } from "./SupportProgramsLive.ts";

const [MAC, WINDOWS] = ["loft-cli-macos-arm64", "loft-cli-windows-x64.exe"] as const;
const GITHUB = "https://github.com/tarik02-org/loft/releases/download";
const encodeSupport = Schema.encodeEffect(Support);
const DAY = 24 * 60 * 60;

const packed = (text: string) => {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  return Effect.promise(() => new Response(stream).bytes());
};

/** A release outside, and a place with a data folder in which one Loft after another runs. */
const makePlace = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const digest = yield* Digest.Digest;
  const root = yield* fs.makeTempDirectoryScoped();
  const there = new Map<string, Uint8Array>();
  const asked: Array<string> = [];
  let address: ReleaseAddress["Service"]["now"] = Effect.undefined;

  const http = HttpClient.make((request, url) =>
    Effect.sync(() => {
      asked.push([url.href, request.headers["authorization"]].filter((one) => one !== undefined).join(" "));
      const file = there.get(url.href);
      return HttpClientResponse.fromWeb(
        request,
        file === undefined ? new Response(null, { status: 404 }) : new Response(new Uint8Array(file)),
      );
    }),
  );
  return {
    data: `${root}/data`,
    there,
    asked,
    at: (to: typeof address) => {
      address = to;
    },
    /** The bundle of a version, which names these programs by what is in them. */
    bundle: Effect.fnUntraced(function* (release: string, programs: Readonly<Record<string, string>>) {
      const bundle = `${root}/${release}`;
      const named: Record<string, Support["programs"][string]> = {};
      for (const [name, text] of Object.entries(programs)) {
        named[name] = {
          file: `${name}.gz`,
          sha256: yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(text)),
          packed: yield* digest.digestHex(Digest.sha256, yield* packed(text)),
        };
      }
      yield* fs.makeDirectory(`${bundle}/link`, { recursive: true });
      yield* fs.writeFileString(`${bundle}/link/support.json`, yield* encodeSupport({ release, programs: named }));
      return bundle;
    }),
    /** Loft from that bundle, until the scope closes. */
    start: (bundle: string) =>
      makeSupportPrograms().pipe(
        Effect.provide([
          Layer.succeed(HttpClient.HttpClient, http),
          Layer.succeed(DataDirectory, { path: `${root}/data` }),
          Layer.succeed(ReleaseAddress, { now: Effect.suspend(() => address) }),
          ConfigProvider.layer(ConfigProvider.fromUnknown({ LOFT_LINK_DIR: `${bundle}/link` })),
        ]),
      ),
  };
});

layer(Layer.merge(NodeServices.layer, NodeCrypto.layer))("programs for other systems", (it) => {
  it.effect("come from the release of this version, once for all who ask, and can be started", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { asked, bundle, start, there } = yield* makePlace;
      there.set(`${GITHUB}/v1/${MAC}.gz`, yield* packed("for a Mac"));
      const { path, sha256 } = yield* start(yield* bundle("v1", { [MAC]: "for a Mac" }));

      // A script says it before anybody has the file.
      expect(yield* sha256(MAC)).toMatch(/^[\da-f]{64}$/);
      expect(asked).toEqual([]);
      const [one, other] = yield* Effect.all([path(MAC), path(MAC)], { concurrency: 2 });
      expect(asked).toEqual([`${GITHUB}/v1/${MAC}.gz`]);
      expect(other).toBe(one);
      expect(yield* fs.readFileString(one)).toBe("for a Mac");
      expect((yield* fs.stat(one)).mode & 0o111).toBe(0o111);
      expect(yield* sha256(WINDOWS)).toBeUndefined();
    }).pipe(Effect.scoped),
  );

  it.effect("are called on Windows as it wants programs to be", () =>
    Effect.gen(function* () {
      const { bundle, start, there } = yield* makePlace;
      // One that the package of Pi's daemon doesn't have.
      const name = "pi-env-windows-tide";
      there.set(`${GITHUB}/v1/${name}.gz`, yield* packed("for Windows"));
      const { path } = yield* start(yield* bundle("v1", { [name]: "for Windows" }));
      expect(yield* path(name)).toMatch(/\/pi-env\.exe$/);
    }).pipe(Effect.scoped),
  );

  it.effect("are not taken if they are others than the bundle says, and a person hears what to do", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { at, bundle, data, start, there } = yield* makePlace;
      const { path } = yield* start(yield* bundle("v1", { [MAC]: "for a Mac" }));
      const { detail } = yield* Effect.flip(path(MAC));
      expect(detail).toBe(
        `GitHub answered 404 when it was asked for ${MAC}.gz. Try again later, update Loft, or put ${MAC}.gz of release v1 into ${data}/support on Loft's server.`,
      );

      there.set(`${GITHUB}/v1/${MAC}.gz`, yield* packed("by somebody else"));
      expect((yield* Effect.flip(path(MAC))).detail).toMatch(/^The download isn't loft-cli-macos-arm64\.gz/);
      expect(yield* fs.readDirectory(`${data}/support/ready`)).toEqual([]);

      there.clear();
      yield* fs.writeFile(`${data}/support/${MAC}.gz`, yield* packed("by somebody else"));
      expect((yield* Effect.flip(path(MAC))).detail).toMatch(/^GitHub answered 404/);
      yield* fs.writeFile(`${data}/support/${MAC}.gz`, yield* packed("for a Mac"));
      // Nobody is asked then, so it doesn't matter that the mirror's credential can't be read.
      at(Effect.fail(new SetupFailed({ detail: "The vault is locked." })));
      expect(yield* fs.readFileString(yield* path(MAC))).toBe("for a Mac");
    }).pipe(Effect.scoped),
  );

  it.effect("come from the address that a person has set for updates, which sees its credential", () =>
    Effect.gen(function* () {
      const { asked, at, bundle, start, there } = yield* makePlace;
      at(Effect.succeed({ url: "https://files.example.com/loft/", sign: HttpClientRequest.bearerToken("a-token") }));
      there.set(`https://files.example.com/loft/${MAC}.gz`, yield* packed("for a Mac"));
      const { path } = yield* start(yield* bundle("v1", { [MAC]: "for a Mac" }));
      yield* path(MAC);
      expect(asked).toEqual([`https://files.example.com/loft/${MAC}.gz Bearer a-token`]);
    }).pipe(Effect.scoped),
  );

  it.effect("are got for the next version as far as they are in use, before that one starts", () =>
    Effect.gen(function* () {
      const { asked, bundle, start, there } = yield* makePlace;
      const { ahead, path, prepare } = yield* start(
        yield* bundle("v1", { [MAC]: "one for a Mac", [WINDOWS]: "one for Windows" }),
      );
      there.set(`${GITHUB}/v1/${MAC}.gz`, yield* packed("one for a Mac"));
      yield* ahead(MAC);
      yield* path(MAC);
      asked.length = 0;

      const next = yield* bundle("v2", { [MAC]: "two for a Mac", [WINDOWS]: "two for Windows" });
      expect((yield* Effect.flip(prepare(next))).detail).toMatch(/release v2/);
      there.set(`${GITHUB}/v2/${MAC}.gz`, yield* packed("two for a Mac"));
      yield* prepare(next);
      expect(asked).toEqual([`${GITHUB}/v2/${MAC}.gz`, `${GITHUB}/v2/${MAC}.gz`]);

      there.clear();
      // Also by a server that has just started, before anybody has connected.
      const restarted = yield* start(yield* bundle("v1", { [MAC]: "one for a Mac", [WINDOWS]: "one for Windows" }));
      const missing = yield* bundle("v4", { [MAC]: "four for a Mac", [WINDOWS]: "four for Windows" });
      expect((yield* Effect.flip(restarted.prepare(missing))).detail).toMatch(/release v4/);
      asked.length = 0;

      const after = yield* start(next);
      yield* after.path(MAC);
      // The same program in the next version is here already.
      yield* after.prepare(yield* bundle("v3", { [MAC]: "two for a Mac" }));
      expect(asked).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect("stay while Loft is off for days, and go a day after the last version that has them", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { bundle, data, start, there } = yield* makePlace;
      const ready = `${data}/support/ready`;
      there.set(`${GITHUB}/v1/${MAC}.gz`, yield* packed("for a Mac"));
      there.set(`${GITHUB}/v1/${WINDOWS}.gz`, yield* packed("for Windows"));
      const one = yield* bundle("v1", { [MAC]: "for a Mac", [WINDOWS]: "for Windows" });
      yield* Effect.scoped(
        Effect.flatMap(start(one), ({ path }) => Effect.forEach([MAC, WINDOWS], (name) => path(name))),
      );
      there.clear();
      const all = yield* fs.readDirectory(ready);
      expect(all).toHaveLength(2);

      yield* TestClock.adjust("10 days");
      const daysAgo = 7 * DAY;
      yield* Effect.forEach(all, (name) => fs.utimes(`${ready}/${name}`, daysAgo, daysAgo));
      yield* Effect.scoped(
        Effect.flatMap(start(one), ({ path }) => Effect.forEach([MAC, WINDOWS], (name) => path(name))),
      );
      expect(yield* fs.readDirectory(ready)).toHaveLength(2);

      const two = yield* bundle("v2", { [MAC]: "for a Mac" });
      yield* Effect.scoped(start(two));
      // The version before may come back.
      expect(yield* fs.readDirectory(ready)).toHaveLength(2);
      yield* Effect.forEach(all, (name) => fs.utimes(`${ready}/${name}`, daysAgo, daysAgo));
      yield* Effect.scoped(start(two));
      expect(yield* fs.readDirectory(ready)).toEqual([expect.stringMatching(/^loft-cli-macos-arm64-/)]);
    }).pipe(Effect.scoped),
  );
});

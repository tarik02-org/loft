import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { SUPPORT } from "@loft/domain/ReleaseFiles";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import { neededOn, takeOut } from "../build/support.ts";
import { PROGRAMS } from "../src/environments/ProgramFiles.ts";
import { placeInBundle } from "../src/site/Support.ts";

it.live("leaves programs for other systems out of a bundle, and gives a package those of its own", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const root = yield* fs.makeTempDirectoryScoped();
    const [bundle, out] = [`${root}/loft`, `${root}/support`];
    for (const name of [...Object.keys(SUPPORT), "pi-env-linux-x64"]) {
      const place = `${bundle}/${placeInBundle(name)}`;
      yield* fs.makeDirectory(place.replace(/\/[^/]*$/, ""), { recursive: true });
      yield* fs.writeFileString(place, `the program ${name}`);
    }
    expect(yield* neededOn(bundle, out, "darwin-arm64")).toEqual([]);

    yield* takeOut(bundle, out, "v1");
    expect((yield* fs.readDirectory(out)).toSorted()).toEqual(Object.values(SUPPORT).toSorted());
    expect(yield* fs.readDirectory(`${bundle}/link`)).toEqual(["support.json"]);
    expect(yield* fs.exists(`${bundle}/bin/pi-env-linux-x64/pi-env`)).toBe(true);
    expect(yield* fs.exists(`${bundle}/bin/pi-env-darwin-arm64/pi-env`)).toBe(false);

    const textsOn = Effect.fnUntraced(function* (system: string) {
      const all = yield* neededOn(bundle, out, system);
      return Object.fromEntries(all.map(({ place, bytes }) => [place, new TextDecoder().decode(bytes)]));
    });
    expect(yield* textsOn("darwin-arm64")).toEqual({
      "link/loft-cli-macos-arm64": "the program loft-cli-macos-arm64",
      "bin/pi-env-darwin-arm64/pi-env": "the program pi-env-darwin-arm64",
    });
    expect(Object.keys(yield* textsOn("win32-x64"))).toEqual([
      "link/loft-cli-windows-x64.exe",
      "bin/pi-env-windows-x64/pi-env.exe",
    ]);
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(NodeServices.layer, NodeCrypto.layer))),
);

it("has a file of the release for each program that Loft gives out", () => {
  const given = Object.values(PROGRAMS).flatMap(({ files }) => Object.values<string>(files));
  expect(given.filter((name) => !(name in SUPPORT))).toEqual([]);
});

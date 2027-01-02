import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, layer } from "@effect/vitest";
import { mapsFor } from "@loft/plugin-build/sourceMaps";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import { build } from "vite-plus";
import { vi } from "vite-plus/test";

import { makePlaces } from "../src/web/places.ts";

const PIER = `import { crane } from "timber";

export function Pier({ boats }) {
  return boats.map((boat) => Buoy(boat));
}
const Buoy = (boat) => [boat, "buoy"];
globalThis.harbour = { Pier, Buoy, crane };
`;
const encode = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

/** Builds a small app as the real one is built, and has the page think that it runs that. */
const openHarbour = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const around = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
  const folder = `${around}/packages/harbour`;
  yield* fs.makeDirectory(`${folder}/src`, { recursive: true });
  yield* fs.makeDirectory(`${around}/node_modules/timber`, { recursive: true });
  yield* fs.writeFileString(`${around}/node_modules/timber/package.json`, encode({ name: "timber", type: "module" }));
  yield* fs.writeFileString(
    `${around}/node_modules/timber/index.js`,
    `export const crane = (load) => ["lifts", load];\n`,
  );
  yield* fs.writeFileString(`${folder}/package.json`, encode({ type: "module" }));
  yield* fs.writeFileString(`${folder}/index.html`, `<script type="module" src="/src/pier.js"></script>`);
  yield* fs.writeFileString(`${folder}/src/pier.js`, PIER);
  yield* Effect.promise(() =>
    build({
      root: folder,
      configFile: false,
      logLevel: "error",
      build: {
        modulePreload: false,
        sourcemap: "hidden",
        rolldownOptions: { output: mapsFor(folder, "packages/harbour") },
      },
    }),
  );
  const assets = `${folder}/dist/assets`;
  const script = (yield* fs.readDirectory(assets)).find((name) => name.endsWith(".js")) ?? "";
  yield* Effect.promise(() => import(/* @vite-ignore */ `${assets}/${script}`));
  const address = `https://loft.example/assets/${script}`;
  const files = new Map([
    [address, yield* fs.readFileString(`${assets}/${script}`)],
    [`${address}.map`, yield* fs.readFileString(`${assets}/${script}.map`)],
  ]);
  vi.spyOn(performance, "getEntriesByType").mockReturnValue([performance.mark(address)]);
  vi.stubGlobal("fetch", (asked: string) =>
    Promise.resolve(files.has(asked) ? new Response(files.get(asked)) : new Response("", { status: 404 })),
  );
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    }),
  );
  // SAFETY: the module above has just put them there.
  return (globalThis as unknown as { readonly harbour: Record<"Pier" | "Buoy" | "crane", () => unknown> }).harbour;
});

layer(NodeServices.layer)("where components are in the code", (it) => {
  it.effect("is found from a built page, by the names that they have there", () =>
    Effect.gen(function* () {
      const { Pier, Buoy, crane } = yield* openHarbour;
      const { placeOf } = yield* makePlaces();
      expect(yield* placeOf(Pier)).toEqual({ name: "Pier", file: "packages/harbour/src/pier.js", line: 3 });
      expect(yield* placeOf(Buoy)).toEqual({ name: "Buoy", file: "packages/harbour/src/pier.js", line: 6 });
      // Of a library, and of nothing that the page has loaded.
      expect(yield* placeOf(crane)).toBeUndefined();
      expect(yield* placeOf(() => "nowhere")).toBeUndefined();
    }),
  );

  it.effect("is found also where another file of the page is gone", () =>
    Effect.gen(function* () {
      const { Pier } = yield* openHarbour;
      const [there] = performance.getEntriesByType("resource");
      vi.spyOn(performance, "getEntriesByType").mockReturnValue([
        performance.mark("https://loft.example/assets/gone.js"),
        ...(there === undefined ? [] : [there]),
      ]);
      const { placeOf } = yield* makePlaces();
      expect(yield* placeOf(Pier)).toMatchObject({ name: "Pier", line: 3 });
    }),
  );
});

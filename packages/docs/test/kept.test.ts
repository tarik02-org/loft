import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { expect, layer } from "@effect/vitest";

/** One file of each thing that goes into the pages. A package that they are made with is there by its own. */
const GOES_IN = [
  "CONTEXT.md",
  "docs/server/grafana-dashboard.json",
  "mise.toml",
  "packages/client/src/files/markdownFiles.ts",
  "packages/docs/package.json",
  "packages/docs/src/diagrams.ts",
  "packages/docs/src/icon.svg",
  "packages/docs/src/pages.ts",
  "packages/docs/src/style.css",
  "packages/docs/vite.config.ts",
  "packages/plugin-build/src/notices.ts",
  "packages/ui/src/styles/prose.css",
  "packages/ui/src/styles/theme.css",
  "packages/ui/src/text/diagramOf.ts",
  "packages/ui/src/text/diagramPicture.ts",
  "packages/ui/src/theme/themeProperties.ts",
  ...[
    "@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2",
    "@fontsource-variable/golos-text/files/golos-text-latin-wght-normal.woff2",
    "@tailwindcss/vite/package.json",
    "@voidzero-dev/vite-plus-core/package.json",
    "hast-util-to-html/package.json",
    "mdast-util-to-hast/package.json",
    "pele/package.json",
    "remark-gfm/package.json",
    "remark-parse/package.json",
    "tailwindcss/index.css",
  ].map((file) => `/node_modules/${file}`),
];

layer(NodeServices.layer, { excludeTestServices: true })((it) => {
  it.effect(
    "is made anew once any file is another one that goes into it",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const root = yield* path.fromFileUrl(new URL("../../..", import.meta.url));
        // As by hand: a test has another `NODE_ENV`, which goes into it too.
        const env = { NODE_ENV: undefined, VITEST: undefined };
        const make = spawner.string(
          ChildProcess.make("pnpm", ["exec", "vp", "run", "-vv", "@loft/docs#build"], {
            cwd: root,
            env,
            extendEnv: true,
          }),
        );
        // It lists what it has read only where it takes what it kept.
        yield* make;
        const said = yield* make;
        expect(said).toContain("Cache hit");
        const read = [...said.matchAll(/^ +'([^']+)'(?: \((?:folder|listing)\))?$/gm)].map(([, file = ""]) => file);
        const documents = yield* fs.glob("docs/**/*.md", { root });
        expect(documents.length).toBeGreaterThan(50);
        const wanted = [...documents, ...GOES_IN, "docs"];
        expect(
          wanted.filter((one) => !read.some((file) => file === one || (one.startsWith("/") && file.endsWith(one)))),
        ).toEqual([]);
      }),
    60_000,
  );
});

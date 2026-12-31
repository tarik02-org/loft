import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type { Plugin } from "vite-plus";

import { toBrotli, toGzip } from "./NodeZlib.ts";

/** What is not compressed already, as fonts and pictures are. */
const TEXTS = new Set([".css", ".html", ".js", ".json", ".svg", ".wasm", ".webmanifest"]);
/** Below that it goes in one packet either way. */
const MIN_BYTES = 1400;

/** The folders are those of `ENCODINGS` in the server's `webRoutes.ts`, which picks one by what the browser takes. */
const ENCODINGS = [
  { folder: ".br", compress: toBrotli },
  { folder: ".gzip", compress: toGzip },
];

const compressAll = Effect.fn("compressAll")(function* (folder: string, outDir: string) {
  const files = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = path.join(folder, outDir);
  const names = yield* files.readDirectory(root, { recursive: true });
  const compressOne = Effect.fnUntraced(function* (name: string) {
    const bytes = yield* files.readFile(path.join(root, name));
    if (bytes.length < MIN_BYTES) {
      return;
    }
    yield* Effect.forEach(
      ENCODINGS,
      Effect.fnUntraced(function* ({ folder: beside, compress: shrink }) {
        const target = path.join(root, beside, name);
        yield* files.makeDirectory(path.dirname(target), { recursive: true });
        yield* files.writeFile(target, yield* shrink(bytes));
      }),
      { concurrency: "unbounded", discard: true },
    );
  });
  yield* Effect.forEach(
    names.filter((name) => TEXTS.has(path.extname(name))),
    compressOne,
    { concurrency: "unbounded", discard: true },
  );
});

/** Leaves the built files compressed beside themselves, so that the server only has to send them. */
export const compress = (): Plugin => {
  let built = { root: "", outDir: "" };
  return {
    name: "loft:compress",
    apply: "build",
    enforce: "post",
    configResolved: ({ root, build: { outDir } }) => {
      built = { root, outDir };
    },
    closeBundle: {
      order: "post",
      sequential: true,
      handler: () => compressAll(built.root, built.outDir).pipe(Effect.provide(NodeServices.layer), Effect.runPromise),
    },
  };
};

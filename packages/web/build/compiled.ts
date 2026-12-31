import * as Effect from "effect/Effect";
import type { TransformOptions } from "oxc-transform-react";
import { transform } from "oxc-transform-react";
import type { Plugin } from "vite-plus";

/** What the app and the shell's own pages are built from: all that may have components. */
const COMPILED =
  /\/(?:packages\/(?:ui|web|plugin|client)\/src|packages\/desktop\/pages|plugins\/[^/]+\/src\/web)\/.+\.tsx?$/;

export const OPTIONS: TransformOptions = {
  jsx: { runtime: "automatic", development: false, refresh: false },
  reactCompiler: { reportDiagnostics: true },
  sourcemap: true,
};

/**
 * The React Compiler for tests, as the app is built with it. The React plugin would compile them for a server, as they
 * run in Node, and that is other code: it remembers nothing.
 */
export const compiled = (): Plugin => ({
  name: "loft:compiled",
  enforce: "pre",
  transform: {
    filter: { id: COMPILED },
    handler: (code, id) => {
      const file = id.split("?")[0] ?? id;
      return Effect.promise(() => transform(file, code, OPTIONS)).pipe(
        Effect.flatMap(({ code: made, map, errors, fatal }) =>
          fatal
            ? Effect.die(new Error(`${file} was not compiled: ${errors.map(({ message }) => message).join("; ")}`))
            : Effect.succeed({ code: made, map: map ?? null }),
        ),
        Effect.runPromise,
      );
    },
  },
});

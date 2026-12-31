import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import { build } from "vite-plus";
import type { Plugin } from "vite-plus";

const SCRIPT = /<script src="\.\/(page\/\w+\.ts)"><\/script>/g;

/** A script with all that it needs, as one that is no module. */
const bundled = (root: string, file: string) =>
  Effect.promise(() =>
    build({
      root,
      configFile: false,
      logLevel: "warn",
      publicDir: false,
      build: {
        write: false,
        modulePreload: false,
        rolldownOptions: { input: file, output: { format: "iife" } },
      },
    }),
  ).pipe(
    Effect.map((made) =>
      [made]
        .flat()
        .flatMap((one) => ("output" in one ? one.output.flatMap((part) => ("code" in part ? part.code : [])) : [])),
    ),
    Effect.flatMap(([code, ...others]) =>
      code === undefined || others.length > 0
        ? Effect.die(new Error(`${file} did not become one script`))
        : Effect.succeed(code.trim()),
    ),
  );

/**
 * The app's layers in their order. Sheets that come later go into the head, so before the app's own: a library's layers
 * would be the first ones, and the app's `base` would take the padding of all that it draws.
 */
const LAYERS = "<style>@layer properties, theme, base, components, utilities;</style>";

/**
 * Moves the style sheet from the head to behind the script that draws the plan: browsers draw nothing of a page before
 * the sheets in its head are there, and all that comes after one in the body waits for it as before.
 */
export const planFirst = (): Plugin => ({
  name: "loft:plan-first",
  apply: "build",
  transformIndexHtml: {
    order: "post",
    handler: (html) => {
      const sheets = [...html.matchAll(/ *<link rel="stylesheet"[^>]*>\n?/g)].map(([sheet]) => sheet);
      return html
        .replaceAll(/ *<link rel="stylesheet"[^>]*>\n?/g, "")
        .replace("</title>", `</title>${LAYERS}`)
        .replace(/( *<div id="root">)/, (root) => `${sheets.join("")}${root}`);
    },
  },
});

/**
 * Puts the scripts of `page/` into the page itself: they are there before anything is drawn, and also when no other file
 * is. The server lets them in by their hashes.
 */
export const pageScripts = (): Plugin => ({
  name: "loft:page-scripts",
  transformIndexHtml: {
    order: "pre",
    handler: (html) =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const web = yield* path.fromFileUrl(new URL("..", import.meta.url));
        const texts = new Map(
          yield* Effect.forEach(html.matchAll(SCRIPT), ([tag, file = ""]) =>
            Effect.map(bundled(web, file), (text) => [tag, text] as const),
          ),
        );
        return html.replaceAll(SCRIPT, (tag) => `<script>${texts.get(tag) ?? ""}</script>`);
      }).pipe(Effect.provide(NodeServices.layer), Effect.runPromise),
  },
});

import * as NodeServices from "@effect/platform-node/NodeServices";
import { docsOfLoft, STYLE } from "@loft/docs/pages";
import { docsFile } from "@loft/domain/DocsFile";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type { Plugin } from "vite-plus";

/** What `pnpm build:docs` has made, as it is. */
const built = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const folder = yield* path.fromFileUrl(new URL("../../docs/dist/docs", import.meta.url));
  const names = yield* fs.readDirectory(folder, { recursive: true });
  const files = yield* Effect.filter(names, (name) =>
    Effect.map(fs.stat(path.join(folder, name)), ({ type }) => type === "File"),
  );
  return yield* Effect.forEach(files.toSorted(), (name) =>
    Effect.map(fs.readFile(path.join(folder, name)), (source) => ({ name: name.replaceAll(path.sep, "/"), source })),
  );
}).pipe(Effect.provide(NodeServices.layer));

const TYPES: ReadonlyMap<string, string> = new Map([
  [".css", "text/css"],
  [".html", "text/html"],
  [".json", "application/json"],
  [".md", "text/markdown"],
  [".svg", "image/svg+xml"],
]);

/** Puts the documentation beside the app, in `docs`. In development it is made anew for each request. */
export const docs = (): Plugin => ({
  name: "loft:docs",
  configureServer: ({ environments, middlewares }) => {
    const style = Effect.gen(function* () {
      const path = yield* Path.Path;
      const file = yield* path.fromFileUrl(new URL(import.meta.resolve("@loft/docs/style.css")));
      const sheet = yield* Effect.promise(() =>
        environments.client.transformRequest(`/@fs/${file.replaceAll(path.sep, "/").replace(/^\//, "")}?direct`),
      );
      return sheet?.code;
    }).pipe(Effect.provide(NodeServices.layer));
    middlewares.use("/docs", ({ url = "", originalUrl = "", headers }, response, next) => {
      const say = (status: number, body: string | Uint8Array, ending = "") => {
        const type = TYPES.get(ending) ?? "text/plain";
        response.writeHead(status, { "content-type": `${type}; charset=utf-8` }).end(body);
      };
      // It is asked for `/docs.css` too, which lies beside the folder.
      if (originalUrl.startsWith("/docs.")) {
        next();
        return;
      }
      if (/^\/docs(?:\?|$)/.test(originalUrl)) {
        response.writeHead(302, { location: "/docs/" }).end();
        return;
      }
      const name = docsFile(url.replace(/\?.*$/, ""), headers.accept).file.slice(1);
      void (name === STYLE ? style : Effect.map(docsOfLoft, (made) => made.get(name))).pipe(
        Effect.map((found) => {
          say(found === undefined ? 404 : 200, found ?? "There is no such page", /\.\w+$/.exec(name)?.[0]);
        }),
        Effect.catchTag(["PlatformError", "DocsBroken"], ({ message }) =>
          Effect.sync(() => {
            say(500, message);
          }),
        ),
        Effect.runPromise,
      );
    });
  },
  generateBundle() {
    return built.pipe(
      Effect.map((files) => {
        for (const { name, source } of files) {
          this.emitFile({ type: "asset", fileName: `docs/${name}`, source });
        }
      }),
      Effect.runPromise,
    );
  },
});

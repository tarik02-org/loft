import { docsFile } from "@loft/domain/DocsFile";
import { APP_BUILD } from "@loft/domain/Update";
import * as Effect from "effect/Effect";
import * as Digest from "effect/crypto/Digest";
import * as Base64 from "effect/encoding/Base64";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as ScopedRef from "effect/ScopedRef";
import * as Semaphore from "effect/Semaphore";
import * as Headers from "effect/http/Headers";
import * as HttpMiddleware from "effect/http/HttpMiddleware";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerRespondable from "effect/http/HttpServerRespondable";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as HttpStaticServer from "effect/http/HttpStaticServer";

import { webDirectory } from "../site/webDirectory.ts";
import { Plugins } from "../plugins/Plugins.ts";
import { OwnApp } from "../updates/OwnApp.ts";
import FAREWELL from "./farewell.browser.js" with { type: "text" };
import { partOfPlugins, withHalves } from "./halves.ts";
import { isPart, keepFiles } from "./keptFiles.ts";
import { tagged } from "./tagged.ts";

export class NoWebApp extends Schema.TaggedError<NoWebApp>()("NoWebApp", { message: Schema.String }) {}

/** Their names have a hash of what is in them. */
const FOREVER = "public, max-age=31536000, immutable";
/** The page names the files of its version, so browsers ask each time whether there is a newer one. */
const ASK = "no-cache";

/**
 * Best first. The build leaves the compressed files in a folder for each, under the names they have in the app, so a
 * file of either is served like any other: `packages/web/build/compress.ts`.
 */
const ENCODINGS = [
  { name: "br", folder: ".br" },
  { name: "gzip", folder: ".gzip" },
] as const;

const NOT_FOUND = HttpServerResponse.empty({ status: 404 });
const compressed = HttpMiddleware.compression();

/** Whether an `Accept-Encoding` allows one. What it names counts more than its `*`. */
function accepts(header: string, encoding: string): boolean {
  const asked = header.split(",").map((part) => part.split(";").map((word) => word.trim().toLowerCase()));
  const found = asked.find(([name]) => name === encoding) ?? asked.find(([name]) => name === "*");
  return found !== undefined && !found.slice(1).some((word) => /^q=0(?:\.0*)?$/.test(word));
}

/** Everything the app runs is in its own files, but for the scripts in the page itself, which are let in by their hashes, and its import map. */
const policyOf = Effect.fnUntraced(function* (page: string) {
  const digest = yield* Digest.Digest;
  const hashes = yield* Effect.forEach(
    page.matchAll(/<script(?: type="importmap")?>([\s\S]*?)<\/script>/g),
    ([, script = ""]) =>
      Effect.map(
        digest.digest(Digest.sha256, new TextEncoder().encode(script)),
        (hash) => `'sha256-${Base64.encode(hash)}'`,
      ),
  );
  return [
    `script-src ${["'self'", "'wasm-unsafe-eval'", ...hashes].join(" ")}`,
    "worker-src 'self' blob:",
    // A page apart cannot lead its frame to somebody else's site, with what it has in the address.
    "frame-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
});

type FileError = Effect.Error<Effect.Success<ReturnType<typeof HttpStaticServer.make>>>;

/** The other one, where the first has no such file. */
const orElse = <A, R, Other>(first: Effect.Effect<A, FileError, R>, other: Effect.Effect<A, Other, R>) =>
  Effect.catchReason(first, "HttpServerError", "RouteNotFound", () => other);

/** Of files and pages alike. */
const GUARDED = {
  "x-content-type-options": "nosniff",
  // Addresses name threads, and nobody else has to know where this Loft is.
  "referrer-policy": "same-origin",
  // Without TLS a browser looks up the hosts of all links ahead, and an agent may have written one that tells something.
  "x-dns-prefetch-control": "off",
};
/** The documentation has no scripts, and shows nothing of others. */
const DOCS_POLICY =
  "default-src 'none'; style-src 'self'; font-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const NO_SUCH_DOCS = HttpServerResponse.text("There is no such page. All pages: /docs/", { status: 404 });

/** Whoever was here while there was an app still has its worker. */
const farewellRoute = HttpRouter.add(
  "GET",
  "/sw.js",
  HttpServerResponse.text(FAREWELL, {
    contentType: "text/javascript; charset=utf-8",
    headers: { "cache-control": "no-store" },
  }),
);

/** Where something else serves the app, as Vite in development. */
const partsRoute = HttpRouter.add(
  "GET",
  "/assets/:part",
  Effect.flatMap(HttpServerRequest.HttpServerRequest, ({ url }) => partOfPlugins(url)),
);

/**
 * The built app, from `LOFT_WEB_DIR`: its files, its page for every address that the app itself understands, and the
 * documentation that was built with it.
 * `HttpStaticServer` keeps to the folder. Parts that this version does not have come from those that others have left.
 * Without the variable there is no such route.
 */
export const webRoutes = Layer.unwrap(
  Effect.gen(function* () {
    const configured = yield* webDirectory;
    if (Option.isNone(configured)) {
      return Layer.merge(farewellRoute, partsRoute);
    }
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = path.resolve(configured.value);
    const page = path.join(root, "index.html");
    if (!(yield* fs.exists(page))) {
      return yield* new NoWebApp({ message: `LOFT_WEB_DIR has no index.html: ${root}` });
    }

    const serve = Effect.fnUntraced(function* (folder: string) {
      const assets = yield* HttpStaticServer.make({ root: folder, cacheControl: FOREVER });
      const app = yield* HttpStaticServer.make({ root: folder, spa: true, cacheControl: ASK });
      return (url: string) => (url.startsWith("/assets/") ? assets : app);
    });
    /** What the build has made in `docs`, and nothing around it. */
    const serveDocs = Effect.fnUntraced(function* (folder: string) {
      const files = yield* HttpStaticServer.make({
        root: path.join(folder, "docs"),
        index: undefined,
        cacheControl: ASK,
      });
      return (url: string) =>
        Effect.updateService(files, HttpServerRequest.HttpServerRequest, (request) => request.modify({ url }));
    });
    const allIn = Effect.fnUntraced(function* (folder: string, serving: typeof serve | typeof serveDocs = serve) {
      return {
        plain: yield* serving(folder),
        encoded: yield* Effect.forEach(ENCODINGS, (encoding) =>
          Effect.map(serving(path.join(folder, encoding.folder)), (files) => ({ name: encoding.name, files })),
        ),
      };
    });
    /** A file as small as the browser can read it. */
    const smallest = (
      { plain, encoded }: Effect.Success<ReturnType<typeof allIn>>,
      url: string,
      accepted = "",
    ): ReturnType<typeof plain> =>
      encoded
        .filter(({ name }) => accepts(accepted, name))
        // What was too small to be compressed is only in the folder itself.
        .reduceRight(
          (otherwise, { name, files }) =>
            orElse(Effect.map(files(url), HttpServerResponse.setHeader("content-encoding", name)), otherwise),
          plain(url),
        );
    const open = Effect.fnUntraced(function* (folder: string) {
      const html = yield* fs.readFileString(path.join(folder, "index.html"));
      const encodedPages = yield* Effect.forEach(ENCODINGS, (encoding) =>
        fs.readFile(path.join(folder, encoding.folder, "index.html")).pipe(
          Effect.map((bytes) => [{ name: encoding.name, bytes }]),
          Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed([])),
        ),
      );
      return {
        folder,
        own: yield* allIn(folder),
        docs: yield* allIn(folder, serveDocs),
        /** Those of other versions, for pages that are open of one. */
        kept: yield* allIn(yield* keepFiles(folder)),
        /**
         * As it was read with its policy, and never again from the folder: another build may be there by then, whose
         * import map this policy does not let in. A browser would go on without plugins for as long as it keeps that page.
         */
        page: html,
        encodedPages: encodedPages.flat(),
        policy: yield* policyOf(html),
      };
    });
    const apps = yield* OwnApp;
    const opened = yield* ScopedRef.fromAcquire(open(apps.root() ?? root));
    const inTurn = yield* Semaphore.make(1);
    const services = yield* Effect.context<Effect.Services<ReturnType<typeof open>>>();
    /** The app that is shown now: another one than before once an agent has made it, or it is gone. */
    const shown = Effect.gen(function* () {
      const folder = apps.root() ?? root;
      if (ScopedRef.getUnsafe(opened).folder !== folder) {
        yield* ScopedRef.set(opened, open(folder)).pipe(
          Effect.provideContext(services),
          Effect.when(Effect.sync(() => ScopedRef.getUnsafe(opened).folder !== folder)),
          // Its page was there when it was shown.
          Effect.orDie,
          Semaphore.withPermits(inTurn, 1),
        );
      }
      return ScopedRef.getUnsafe(opened);
    });
    const worker = yield* serve(root);

    const docs = Effect.gen(function* () {
      const { url, headers } = yield* HttpServerRequest.HttpServerRequest;
      const asked = url.replace(/\?.*$/, "").slice("/docs".length);
      if (asked === "") {
        // The pages lead to each other from their folder.
        return HttpServerResponse.redirect("/docs/");
      }
      const { file, isByAccept } = docsFile(asked, headers["accept"]);
      const found = yield* orElse(
        smallest((yield* shown).docs, file, headers["accept-encoding"]),
        Effect.succeed(NO_SUCH_DOCS),
      );
      return HttpServerResponse.setHeaders(found, {
        ...GUARDED,
        vary: isByAccept ? "Accept, Accept-Encoding" : "Accept-Encoding",
        "content-security-policy": DOCS_POLICY,
      });
    }).pipe(Effect.catchTag("HttpServerError", HttpServerRespondable.toResponse));
    const docsRoutes = HttpRouter.addAll([
      HttpRouter.route("GET", "/docs", docs),
      HttpRouter.route("GET", "/docs/*", docs),
    ]);

    const appRoute = HttpRouter.add(
      "GET",
      "/*",
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const { url, headers } = request;
        // Whoever asks for something of the API that is not there must not take the page for its answer.
        if (/^\/api(?:[/?]|$)/.test(url)) {
          return NOT_FOUND;
        }
        // Always its own: one that does not work would stay in browsers, also after the way back.
        if (/^\/sw\.js(?:\?|$)/.test(url)) {
          return yield* worker(url);
        }
        const { own, kept, page: html, encodedPages, policy } = yield* shown;
        const from = (files: typeof own) => smallest(files, url, headers["accept-encoding"]);
        // Where the kept ones cannot be read, there are none.
        const ofOthers = Effect.catchTag(from(kept), "HttpServerError", () => partOfPlugins(url));
        const asksForPage = headers["accept"]?.includes("text/html") === true;
        // Whether a browser has the page is not for its file to say.
        const whole = Effect.provideService(
          from(own),
          HttpServerRequest.HttpServerRequest,
          request.modify({ headers: Headers.removeMany(headers, ["if-none-match", "if-modified-since"]) }),
        );
        const found = yield* isPart(url.replace(/\?.*$/, ""))
          ? orElse(from(own), ofOthers)
          : asksForPage && !url.startsWith("/assets/")
            ? whole
            : from(own);
        const isPage = found.headers["content-type"]?.startsWith("text/html") === true;
        const pageNow = Effect.gen(function* () {
          const type = "text/html; charset=utf-8";
          // Also for a browser that has the page, as it may have it with another policy.
          const more = { "cache-control": ASK, "content-security-policy": policy };
          const halves = asksForPage ? yield* (yield* Plugins).halves : [];
          if (halves.length > 0) {
            return yield* compressed(Effect.flatMap(withHalves(html, halves), (made) => tagged(made, type, more)));
          }
          const encoded = encodedPages.find(({ name }) => accepts(headers["accept-encoding"] ?? "", name));
          return encoded === undefined
            ? yield* tagged(html, type, more)
            : yield* tagged(encoded.bytes, type, { ...more, "content-encoding": encoded.name });
        });
        const response = isPage ? yield* pageNow : found;
        return HttpServerResponse.setHeaders(response, {
          vary: "Accept-Encoding",
          ...GUARDED,
          ...(isPage && apps.name() !== undefined ? { [APP_BUILD]: "agent" } : {}),
        });
      }).pipe(Effect.catchTag("HttpServerError", HttpServerRespondable.toResponse)),
    );
    return Layer.merge(docsRoutes, appRoute);
  }),
);

import { mimeTypeOf } from "@loft/domain/mimeType";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as HttpMiddleware from "effect/http/HttpMiddleware";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { Plugins } from "../plugins/Plugins.ts";
import type { PluginHalf } from "../plugins/Plugins.ts";

// The halves in the app of plugins that did not come with Loft. They are files of the page as its own are: with a hash
// in their names, for everybody who gets the page, and kept by the browser and the worker.

/** Those that the app itself shows nobody. */
const TYPES: Readonly<Record<string, string>> = {
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
};
const compressed = HttpMiddleware.compression();
const NOT_FOUND = HttpServerResponse.empty({ status: 404 });
const FOREVER = "public, max-age=31536000, immutable";

/** The classes of the app and of the halves that begin with these files, under a name of what is in it. */
const sheetOf = Effect.fnUntraced(function* (first: ReadonlyArray<string>) {
  const digest = yield* Digest.Digest;
  const css = yield* (yield* Plugins).stylesOf(first);
  const hash = yield* Effect.orDie(digest.digestHex(Digest.sha256, new TextEncoder().encode(css)));
  // With what it is made of, as another server may be asked for it.
  return { css, address: UrlPath.make`/assets/plugins-${hash.slice(0, 8)}.css?of=${first.join(",")}` };
});

const linksIn = (page: string, halves: ReadonlyArray<PluginHalf>, sheet: string): string => {
  const links = halves.flatMap(({ id, first }) =>
    first.map((name, nth) => {
      const whose = nth === 0 ? ` data-in-place="${id}"` : "";
      return `<link data-inside crossorigin href="/assets/${name}"${whose}>`;
    }),
  );
  const of = halves.map(({ first: [name = ""] }) => `/assets/${name}`).toSorted();
  const styles = `<link rel="stylesheet" crossorigin href="${sheet}" data-plugins="${of.join(",")}">`;
  return (
    page
      // One is not loaded only to have another in its place. The page still knows where it is, as it may be wanted back.
      .replaceAll(/<link [^>]*data-plugin="([^"]*)"[^>]*>/g, (link, id) =>
        halves.some((half) => half.id === id) ? link.replace(" data-inside", "") : link,
      )
      // Behind the import map, and beside those that the page has.
      .replace("<link data-inside", (link) => `${links.join("")}${link}`)
      .replace('<div id="root">', (root) => `${styles}${root}`)
  );
};

/**
 * The page with these in it: their modules are on their way with those of the app, and their styles are there before
 * anything is drawn.
 */
export const withHalves = Effect.fnUntraced(function* (page: string, halves: ReadonlyArray<PluginHalf>) {
  const { address } = yield* sheetOf(halves.flatMap(({ first }) => first.slice(0, 1)));
  return linksIn(page, halves, address);
});

/** A file of such a half, or the sheet of all. */
export const partOfPlugins = Effect.fnUntraced(function* (url: string) {
  const { pathname, searchParams } = new URL(url, "http://loft");
  const name = pathname.slice("/assets/".length);
  const of = searchParams.get("of");
  if (of !== null) {
    const { css, address } = yield* sheetOf(of.split(","));
    // While one Loft takes the place of another, the page may be of one and this the other, which has other classes.
    const isSame = address.startsWith(`${pathname}?`);
    return HttpServerResponse.text(css, {
      contentType: "text/css; charset=utf-8",
      headers: { "cache-control": isSame ? FOREVER : "no-store" },
    });
  }
  const part = yield* (yield* Plugins).partOf(name);
  return part === undefined
    ? NOT_FOUND
    : HttpServerResponse.uint8Array(part, {
        contentType: TYPES[name.split(".").at(-1) ?? ""] ?? mimeTypeOf(name),
        headers: { "cache-control": FOREVER, "x-content-type-options": "nosniff" },
      });
}, compressed);

import * as NodeServices from "@effect/platform-node/NodeServices";
import { Notices, joined } from "@loft/domain/Licenses";
import type { Noted } from "@loft/domain/Licenses";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { findPkgRoot } from "rolldown-license-plugin";
import type { Plugin, Rolldown } from "vite-plus";

export const encodeNotices = Schema.encodeSync(Notices);
export const decodeNotices = Schema.decodeEffect(Notices);

/** By which code of others may be passed on in a bundle, if their text goes along. In small letters. */
const PASSED_ON: ReadonlySet<string> = new Set([
  "0bsd",
  "apache-2.0",
  "blueoak-1.0.0",
  "bsd-2-clause",
  "bsd-3-clause",
  "isc",
  "mit",
  "ofl-1.1",
  "unlicense",
]);

/** Packages under other terms that are passed on all the same, and why. */
const EXCEPT: ReadonlyMap<string, string> = new Map([
  ["@anthropic-ai/claude-agent-sdk", "The owner of Loft has decided so, knowing its terms, as other apps on it do."],
  ["openpgp", "It is not built in: people can put another version of it in its place, as the LGPL wants."],
]);

/** Of one under two licenses at once, both have to be there. */
const mayBePassedOn = (license: string) =>
  license
    .toLowerCase()
    .replaceAll(/[()]/g, "")
    .split(" and ")
    .every((one) => PASSED_ON.has(one));

/** The code of a package may not be passed on, or nobody knows whether it may. */
export class NotPassedOn extends Schema.TaggedError<NotPassedOn>()("NotPassedOn", {
  package: Schema.String,
  license: Schema.String,
}) {
  override readonly message =
    this.license === ""
      ? `${this.package} says nothing of its license`
      : `${this.package} is under ${this.license}, which is not in the list of plugin-build/src/notices.ts`;
}

/** By their names, the files, or folders of such, in which a package has its license, and what it says of the work of others in it. */
const TERMS = /^(?:(?:un)?licen[cs]e|copying|copyright|notice|third[-_ ]?party)[^.]*(?:\.(?:md|txt))?$/i;

const License = Schema.Union([Schema.String, Schema.Struct({ type: Schema.String })]);
const decodeAbout = Schema.decodeEffect(
  Schema.fromJsonString(
    Schema.Struct({
      name: Schema.String,
      version: Schema.String,
      license: Schema.optionalKey(License),
      author: Schema.optionalKey(Schema.Union([Schema.String, Schema.Struct({ name: Schema.String })])),
      /** As packages said it long ago. */
      licenses: Schema.optionalKey(Schema.Array(License)),
    }),
  ),
);

/** What such licenses say as everybody has them, for a package that has no text of its own, with its holder. */
const usualTexts = Effect.fnUntraced(function* (license: string, holder: string) {
  const { default: known } = yield* Effect.promise(() => import("spdx-license-list/full.js"));
  const wanted = license.toLowerCase().replaceAll(/[()]/g, "").split(" and ");
  return wanted.flatMap((id) =>
    Object.entries(known)
      .filter(([name]) => name.toLowerCase() === id)
      .map(([, { licenseText }]) =>
        licenseText.replace(/(?:^Copyright \(c\).*(?:\n|$))+/m, `Copyright (c) ${holder}\n`),
      ),
  );
});

/** What the package in a folder says of its terms. It fails for one that may not be passed on. */
export const notedIn = Effect.fn("notedIn")(function* (folder: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const said = yield* decodeAbout(yield* fs.readFileString(path.join(folder, "package.json")));
  const { name, version } = said;
  const license = [said.license ?? said.licenses ?? []]
    .flat()
    .map((one) => (typeof one === "string" ? one : one.type))
    .join(" AND ");
  if (!mayBePassedOn(license) && !EXCEPT.has(name)) {
    return yield* new NotPassedOn({ package: name, license });
  }
  const texts = yield* Effect.forEach(
    (yield* fs.readDirectory(folder)).filter((file) => TERMS.test(file)).toSorted(),
    Effect.fnUntraced(function* (called) {
      const place = path.join(folder, called);
      const isFolder = (yield* fs.stat(place)).type === "Directory";
      const files = isFolder
        ? (yield* fs.readDirectory(place)).toSorted().map((file) => path.join(place, file))
        : [place];
      return yield* Effect.forEach(files, (file) => fs.readFileString(file));
    }),
  );
  const { author = `the authors of ${name}` } = said;
  const holder = typeof author === "string" ? author.replace(/ *[<(].*$/, "") : author.name;
  const noted: Noted =
    texts.length > 0
      ? { name, version, license, texts: texts.flat() }
      : {
          name,
          version,
          license,
          about: `It comes without a text of its own, so this is the usual one: https://www.npmjs.com/package/${name}/v/${version}`,
          texts: yield* usualTexts(license, holder),
        };
  return noted;
});

/**
 * Notes the packages of a build whose code is in it, or a file of theirs, such as a font. `more` are the folders of those
 * that only a style sheet imports, as nothing tells of them. It has the build fail for one that may not be passed on.
 */
export const licenses = (
  done: (noted: ReadonlyArray<Noted>, context: Rolldown.PluginContext) => void,
  more: ReadonlyArray<string> = [],
): Plugin<never> => {
  /** What Vite names files from. */
  let root = "";
  return {
    name: "loft:licenses",
    configResolved: (config) => {
      root = config.root;
    },
    generateBundle(_options, bundle) {
      const files = Object.values(bundle).flatMap((part) =>
        part.type === "chunk" ? Object.keys(part.modules) : part.originalFileNames,
      );
      return Effect.gen(function* () {
        const path = yield* Path.Path;
        const folders = new Set(
          files.flatMap((file) => {
            // Whole, as `findPkgRoot` looks for `/node_modules/`, and that may be right in the root.
            const folder = file.startsWith("\0") ? null : findPkgRoot(path.resolve(root, file.replace(/\?.*$/, "")));
            return folder === null ? [] : [folder];
          }),
        );
        return yield* Effect.forEach([...folders, ...more], notedIn, { concurrency: 16 });
      }).pipe(
        Effect.map((noted) => {
          done(noted, this);
        }),
        Effect.provide(NodeServices.layer),
        Effect.runPromise,
      );
    },
  };
};

/** Writes that beside the bundle, as `licenses-<part>`, for who puts the terms of several together. */
export const licensesIn = (part: string, more?: ReadonlyArray<string>) =>
  licenses((noted, context) => {
    context.emitFile({ type: "asset", fileName: `licenses-${part}`, source: encodeNotices(noted) });
  }, more);

/** The same for people: what goes along with a bundle that has the work of others in it. */
export const noticesOf = (all: Iterable<Noted>): string =>
  [
    "# Third-party notices\n",
    ...joined(all).map(({ name, version, license, about, texts }) =>
      [
        `## ${`${name} ${version}`.trim()}\n\n${license}\n`,
        ...(about === undefined ? [] : [`${about}\n`]),
        ...texts.map((text) => `~~~~text\n${text}\n~~~~\n`),
      ].join("\n"),
    ),
  ].join("\n");

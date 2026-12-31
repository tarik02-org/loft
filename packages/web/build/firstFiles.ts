import * as NodePath from "@effect/platform-node/NodePath";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import { build } from "vite-plus";
import type { Plugin } from "vite-plus";

/** Most of what plugins take from the app: it is there from its beginning in any case, and so in one module. */
export const SHARED = "virtual:shared";

const sourceOf = (file: string) =>
  Path.Path.pipe(
    Effect.flatMap((path) => path.fromFileUrl(new URL(`../src/${file}`, import.meta.url))),
    Effect.provide(NodePath.layer),
    Effect.runSync,
  );
/** What a page begins with, whoever comes. */
const ENTRY = sourceOf("main.tsx");
/** Where it goes on once somebody is signed in. */
const APP = sourceOf("app.tsx");

/** These, and all that they cannot do without. */
function withNeeded(begins: ReadonlyArray<string>, neededBy: (id: string) => ReadonlyArray<string>) {
  const all = new Set(begins);
  for (const id of all) {
    for (const needed of neededBy(id)) {
      all.add(needed);
    }
  }
  return all;
}

interface Modules {
  readonly getModuleInfo: (id: string) => { readonly importedIds: ReadonlyArray<string> } | null;
}

/** What is in the page for whoever comes, by a build of that alone: of what a module imports, much is left out of it. */
const readWayIn = Effect.promise(() =>
  build({
    root: import.meta.dirname,
    configFile: false,
    logLevel: "error",
    publicDir: false,
    build: {
      write: false,
      minify: false,
      rolldownOptions: { input: ENTRY, external: ["#/app.tsx", "#/styles/styles.css"], output: { format: "es" } },
    },
  }),
).pipe(
  Effect.map(
    (made) =>
      new Set(
        [made].flat().flatMap((one) =>
          "output" in one
            ? // What it loads later is no part of it.
              one.output.flatMap((part) => (part.type === "chunk" && part.isEntry ? Object.keys(part.modules) : []))
            : [],
        ),
      ),
  ),
);

/** What stands at an address, as `kindOf` of `src/start/plan.ts` says it, and where that begins. */
const PAGES = {
  list: sourceOf("components/phone/ThreadsPage.tsx"),
  start: sourceOf("components/home/Home.tsx"),
  thread: sourceOf("components/dock/Dock.tsx"),
} as const;

/** What is in several of them is in the first of these, and that of the way in before all. */
const FILES = ["entry", "app", "list", "start", "thread"] as const;
const LIBRARIES = "libraries";
/** A file takes along what its modules need, unless that is in one with a higher priority. */
const NAMES = FILES.toReversed().flatMap((file) => [file, `${file}-${LIBRARIES}`]);

/**
 * What is loaded first in a few files, not one for each set of parts that share something: that of the way in, of the
 * app, and of each page that somebody may begin with. Without TLS a browser asks for six files at a time. Libraries are on
 * their own, as most versions of Loft change none.
 */
export const firstFiles = (): Plugin => {
  let wayIn: ReadonlySet<string> = new Set([ENTRY]);
  let known: Readonly<Record<(typeof FILES)[number], ReadonlySet<string>>> | undefined;
  const fileOf = (id: string, modules: Modules): string | undefined => {
    const from = (...begins: ReadonlyArray<string>) =>
      withNeeded(begins, (one) => modules.getModuleInfo(one)?.importedIds ?? []);
    known ??= {
      entry: wayIn,
      app: from(APP, `\0${SHARED}`),
      list: from(PAGES.list),
      start: from(PAGES.start),
      thread: from(PAGES.thread),
    };
    const all = known;
    const file = FILES.find((name) => all[name].has(id));
    return file !== undefined && id.includes("/node_modules/") ? `${file}-${LIBRARIES}` : file;
  };
  return {
    name: "loft:first-files",
    apply: "build",
    config: () => ({
      build: {
        rolldownOptions: {
          output: {
            codeSplitting: {
              // A file takes along what its modules need, unless that is in one with a higher priority.
              groups: NAMES.map((name, priority) => ({
                priority,
                name: (id: string, modules: Modules) => (fileOf(id, modules) === name ? name : null),
              })),
            },
          },
        },
      },
    }),
    buildStart: () =>
      readWayIn.pipe(
        Effect.map((found) => {
          wayIn = found;
        }),
        Effect.runPromise,
      ),
  };
};

interface Chunk {
  readonly fileName: string;
  readonly facadeModuleId: string | null;
  readonly imports: ReadonlyArray<string>;
}

/** The files that the app begins with, without those that every page has, and what else each of these pages needs. */
export function filesOfApp(chunks: ReadonlyArray<Chunk>) {
  const byName = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
  const from = (isBegin: (module: string) => boolean) =>
    withNeeded(
      chunks.flatMap(({ fileName, facadeModuleId }) =>
        facadeModuleId !== null && isBegin(facadeModuleId) ? [fileName] : [],
      ),
      (file) => byName.get(file)?.imports ?? [],
    );
  // The entry of the page is its HTML.
  const ofAll = from((module) => module === ENTRY || module.endsWith("/web/index.html"));
  const ofApp = [...from((module) => module === `\0${SHARED}` || module === APP)].filter((file) => !ofAll.has(file));
  const known = new Set([...ofAll, ...ofApp]);
  const ofPages = Object.entries(PAGES).map(
    ([page, begin]) => [page, [...from((module) => module === begin)].filter((file) => !known.has(file))] as const,
  );
  return { ofApp, ofPages };
}

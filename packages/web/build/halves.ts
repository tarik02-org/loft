import * as NodeServices from "@effect/platform-node/NodeServices";
import { buildWebHalf } from "@loft/plugin-build/buildPlugin";
import type { WebHalf } from "@loft/plugin-build/buildPlugin";
import type { Noted } from "@loft/domain/Licenses";
import { encodeNotices } from "@loft/plugin-build/notices";
import { AT_ONCE, SHARED_IN_APP, SHARED_MODULE } from "@loft/plugin-build/shared";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { HtmlTagDescriptor, Plugin } from "vite-plus";

import { SHARED, filesOfApp } from "./firstFiles.ts";
import { own } from "./sources.ts";

/** Before the name of each of the others, which is loaded with what needs it. */
const OWN = "virtual:shared/";
/** Nobody loads it. With it these are parts that load later, and each is there with all that it exports. */
const LATER = "virtual:shared-later";

const others = SHARED_IN_APP.filter((name) => !AT_ONCE.has(name));
/** These are no modules, but what Node had before. What they are is their default export. */
const isOld = (name: string) => name === "react" || name.startsWith("react/");

const codeOf = (id: string): string | null => {
  const names = [...AT_ONCE];
  switch (id) {
    case SHARED:
      return [
        ...names.map((name, at) => `import ${isOld(name) ? "" : "* as "}m${at} from "${name}";`),
        `export { ${names.map((name, at) => `m${at} as "${name}"`).join(", ")} };`,
      ].join("\n");
    case LATER:
      return `export const all = [${others.map((name) => `() => import("${OWN}${name}")`).join(", ")}];`;
    default:
      return id.startsWith(OWN) ? `export * from "${id.slice(OWN.length)}";` : null;
  }
};

const encodeMap = Schema.encodeSync(
  Schema.fromJsonString(Schema.Struct({ imports: Schema.Record(Schema.String, Schema.String) })),
);
/** Only named here: `src/start/bringApp.ts` asks for it, and for that of a page where the address is of such a one. */
const inside = (href: string, more: Record<string, string> = {}, page: string | true = true): HtmlTagDescriptor => ({
  tag: "link",
  attrs: { "data-inside": page, crossorigin: true, href, ...more },
  injectTo: "head",
});

/**
 * The halves of plugins in the app are modules of their own, built apart from it: those of Loft's own here, and any
 * other by its author. They find what they share with the app by the import map of the page, which is the same for
 * whatever plugin comes later. The app begins with all of them at once: the links are for the browser, and tell the app
 * where each is.
 */
export const halves = (): Plugin => {
  let isBuild = false;
  let building: Promise<ReadonlyArray<WebHalf & { readonly id: string; readonly packages: ReadonlyArray<Noted> }>> =
    Promise.resolve([]);
  return {
    name: "loft:halves",
    configResolved: ({ command }) => {
      isBuild = command === "build";
    },
    buildStart() {
      if (!isBuild) {
        return;
      }
      this.emitFile({ type: "chunk", id: SHARED, name: "shared", preserveSignature: "strict" });
      this.emitFile({ type: "chunk", id: LATER, name: "later", preserveSignature: "strict" });
      building = Effect.gen(function* () {
        return yield* Effect.forEach(
          yield* own,
          ({ id, folder }) => Effect.map(buildWebHalf(folder), (half) => ({ ...half, id })),
          { concurrency: 4 },
        );
      }).pipe(Effect.provide(NodeServices.layer), Effect.runPromise);
    },
    resolveId: (id) => (codeOf(id) !== null ? `\0${id}` : null),
    load: (id) => (id.startsWith("\0") ? codeOf(id.slice(1)) : null),
    transformIndexHtml: {
      order: "post",
      handler: (_html, { bundle }) =>
        Effect.gen(function* () {
          const chunks = Object.values(bundle ?? {}).flatMap((one) => (one.type === "chunk" ? [one] : []));
          const addressOf = (module: string) => {
            const chunk = chunks.find(({ facadeModuleId }) => facadeModuleId === `\0${module}`);
            return bundle === undefined
              ? Effect.succeed(`/@id/__x00__${module}`)
              : chunk === undefined
                ? Effect.die(new Error(`${module} has no file of its own`))
                : Effect.succeed(`/${chunk.fileName}`);
          };
          const shared = yield* addressOf(SHARED);
          const later = yield* Effect.forEach(others, (name) =>
            Effect.map(addressOf(`${OWN}${name}`), (at) => [name, at] as const),
          );
          const imports = { [SHARED_MODULE]: shared, ...Object.fromEntries(later) };
          const all = yield* Effect.promise(() => building);
          const map: HtmlTagDescriptor = {
            tag: "script",
            attrs: { type: "importmap" },
            children: encodeMap({ imports }),
            // Before all that is a module, or older browsers do not look at it.
            injectTo: "head-prepend",
          };
          const { ofApp, ofPages } = filesOfApp(chunks);
          return [
            map,
            ...ofApp.map((file) => inside(`/${file}`)),
            ...all.flatMap(({ id, first }) =>
              first.map((file, nth) => inside(`/assets/${file}`, nth === 0 ? { "data-plugin": id } : {})),
            ),
            ...ofPages.flatMap(([page, files]) => files.map((file) => inside(`/${file}`, {}, page))),
          ];
        }).pipe(Effect.runPromise),
    },
    generateBundle() {
      return Effect.promise(() => building).pipe(
        Effect.map((all) => {
          for (const [name, source] of all.flatMap(({ files }) => [...files])) {
            this.emitFile({ type: "asset", fileName: `assets/${name}`, source });
          }
          this.emitFile({
            type: "asset",
            fileName: "licenses-halves",
            source: encodeNotices(all.flatMap(({ packages }) => packages)),
          });
        }),
        Effect.runPromise,
      );
    },
  };
};

import * as Effect from "effect/Effect";
import { build } from "vite-plus";
import type { Plugin } from "vite-plus";

import { AT_ONCE, SHARED_MODULE } from "./shared.ts";

/** These are no modules, but what Node had before, so nobody can read off them what they export. */
const isOld = (name: string) => name === "react" || name.startsWith("react/");

/**
 * Libraries that the shared modules only use. To read them all takes most of the time, and says nothing of what the
 * modules export: only those of `@tanstack` hand on all of another.
 */
const ONLY_USED = /^(?!@loft\/|effect\/|@tanstack\/)[@a-z]/;

/** What each module exports that the app has in one: `make` and all others of `effect/Effect`. */
const readNames = Effect.gen(function* () {
  const modules = [...AT_ONCE].filter((name) => !isOld(name));
  const made = yield* Effect.promise(() =>
    build({
      root: import.meta.dirname,
      configFile: false,
      logLevel: "error",
      publicDir: false,
      build: {
        write: false,
        minify: false,
        rolldownOptions: {
          external: ONLY_USED,
          input: Object.fromEntries(modules.map((name, at) => [String(at), name])),
          preserveEntrySignatures: "strict",
        },
      },
    }),
  );
  const chunks = [made].flat().flatMap((one) => ("output" in one ? one.output : []));
  const old = yield* Effect.forEach([...AT_ONCE].filter(isOld), (name) =>
    Effect.map(
      Effect.promise((): Promise<object> => import(name)),
      (module) => [name, Object.keys(module).filter((one) => one !== "module.exports")] as const,
    ),
  );
  return new Map<string, ReadonlyArray<string>>([
    ...old,
    ...chunks.flatMap((one) =>
      one.type === "chunk" && one.isEntry ? [[modules[Number(one.name)] ?? "", one.exports] as const] : [],
    ),
  ]);
});

const OURS = "\0loft-shared:";
const IS_OURS = /^\0loft-shared:/;
/**
 * What the compiler of React has each component import. React has the same itself, and this one is no module: around it
 * each half would have all names that React exports.
 */
const COMPILED = "react/compiler-runtime";
/** It takes a second, and is the same for every plugin that is built here. */
const names = Effect.runSync(Effect.cached(readNames));

/** Has a half take most of what is shared from the one module that the app has it in. */
export const sharedModule = (): Plugin => ({
  name: "loft-shared",
  enforce: "pre",
  applyToEnvironment: ({ name }) => name === "client",
  resolveId: {
    order: "pre",
    filter: { id: /^[^.]/ },
    handler: (name) =>
      AT_ONCE.has(name) || name === COMPILED ? { id: `${OURS}${name}`, moduleSideEffects: false } : null,
  },
  load: {
    filter: { id: IS_OURS },
    handler: (id) => {
      const name = id.slice(OURS.length);
      if (name === COMPILED) {
        return `import { "react" as all } from "${SHARED_MODULE}";\nexport const { c } = all.__COMPILER_RUNTIME;`;
      }
      return Effect.runPromise(
        Effect.map(names, (known) => {
          const all = known.get(name) ?? [];
          return [
            `import { "${name}" as all } from "${SHARED_MODULE}";`,
            // What Node had before is its own default export.
            ...all.map((one, at) => `const v${at} = ${isOld(name) && one === "default" ? "all" : `all["${one}"]`};`),
            `export { ${all.map((one, at) => `v${at} as "${one}"`).join(", ")} };`,
          ].join("\n");
        }),
      );
    },
  },
});

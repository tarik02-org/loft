import { init, parse } from "es-module-lexer";
import * as Effect from "effect/Effect";

/** What a file of JavaScript takes from others. */
export interface Imported {
  readonly name: string;
  /** Whether it is only taken as the code runs, by `import()`. */
  readonly isLater: boolean;
}

/** Those of a file that was built. Of an `import()` with a name that is only known as it runs there is nothing to say. */
export const importsOf = Effect.fnUntraced(function* (code: string) {
  yield* Effect.promise(init);
  const [found] = parse(code);
  return found.flatMap((item): ReadonlyArray<Imported> => {
    if (typeof item.specifier !== "string" || (item.type === "dynamic" && item.glob)) {
      return [];
    }
    return [{ name: item.specifier, isLater: item.type === "dynamic" }];
  });
});

const nextTo = (name: string): string | undefined => (name.startsWith("./") ? name.slice(2) : undefined);

/** Of files that find each other beside themselves, those that one cannot do without: itself first. */
export const neededWith = Effect.fnUntraced(function* (entry: string, files: ReadonlyMap<string, string | Uint8Array>) {
  const needed = new Set([entry]);
  for (const file of needed) {
    const code = files.get(file);
    const imports = typeof code === "string" ? yield* importsOf(code) : [];
    for (const { name, isLater } of imports) {
      const other = nextTo(name);
      if (!isLater && other !== undefined && files.has(other)) {
        needed.add(other);
      }
    }
  }
  return [...needed];
});

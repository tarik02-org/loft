import { originalPositionFor, TraceMap } from "@jridgewell/trace-mapping";
import * as Effect from "effect/Effect";

import type { Component } from "./components.ts";
import { NotRead, read } from "./read.ts";

/** Where a component is in the code, by the names that it has there. */
export interface Place {
  /** None for one that the code gives no name. */
  readonly name: string | null;
  /** From the top of the repository: `packages/ui/src/base/button.tsx`. */
  readonly file: string;
  readonly line: number;
}
type Code = Component["code"];

/** The files that the page runs its code from. */
const scripts = (): ReadonlyArray<string> => [
  ...new Set(
    performance
      .getEntriesByType("resource")
      .map(({ name }) => name)
      .filter((address) => /\/assets\/[^/?]+\.js$/.test(address)),
  ),
];

/** Where the name of a function is, by where its code begins: `function o(` and `class o ` have it in there, `o=()=>` before. */
export function nameAt(script: string, begin: number, name: string): number {
  const inside = /^(?:async )?(?:function\*? ?|class )/.exec(script.slice(begin, begin + 20))?.[0].length;
  if (inside !== undefined) {
    return begin + inside;
  }
  const before = begin - name.length - 1;
  return name !== "" && script.slice(before, begin) === `${name}=` ? before : begin;
}

/** Of the repository, and not of a library. */
const isOwn = (file: string): boolean => /^(?:packages|plugins)\//.test(file);

const without =
  <A>(instead: A) =>
  ({ cause }: NotRead) =>
    Effect.as(Effect.logWarning("A file of the app could not be read", { error: cause }), instead);

const mapAt = (address: string) =>
  Effect.flatMap(read(address), (map) =>
    Effect.try({ try: () => new TraceMap(map), catch: (cause) => new NotRead({ cause }) }),
  );

/**
 * Finds components in the code that they were built from. A built page has short names and no places. But a function
 * tells its text, and that is found in the files of the page, whose maps lie beside them. No component is called for that.
 */
export const makePlaces = Effect.fn("makePlaces")(function* () {
  const files = yield* Effect.forEach(scripts(), (address) =>
    Effect.all({
      // One that did not come has nothing of what is looked for. The others may.
      script: Effect.cached(Effect.catchTag(read(address), "NotRead", without(""))),
      map: Effect.cached(mapAt(`${address}.map`)),
    }),
  );
  const known = new Map<Code, Place | undefined>();

  const find = Effect.fnUntraced(function* (code: Code) {
    const text = Function.prototype.toString.call(code);
    const found = yield* Effect.forEach(
      files,
      ({ script, map }) =>
        Effect.map(script, (all) => {
          const begin = all.indexOf(text);
          return begin === -1 ? [] : [{ all, map, begin, isOne: !all.includes(text, begin + 1) }];
        }),
      { concurrency: 16 },
    );
    const [first, ...others] = found.flat();
    // Which of several it is, nobody can tell.
    if (first === undefined || others.length > 0 || !first.isOne) {
      return undefined;
    }
    const before = first.all.slice(0, nameAt(first.all, first.begin, code.name)).split("\n");
    const { source, line, name } = originalPositionFor(yield* first.map, {
      line: before.length,
      column: before.at(-1)?.length ?? 0,
    });
    return source === null || !isOwn(source) ? undefined : { name, file: source, line };
  });

  return {
    /** Nothing for one of a library, or of a page that is not built. */
    placeOf: (code: Code): Effect.Effect<Place | undefined> =>
      Effect.suspend(() =>
        known.has(code)
          ? Effect.succeed(known.get(code))
          : find(code).pipe(
              Effect.catchTag("NotRead", without(undefined)),
              Effect.tap((place) =>
                Effect.sync(() => {
                  known.set(code, place);
                }),
              ),
            ),
      ),
  };
});
export type Places = Effect.Success<ReturnType<typeof makePlaces>>;

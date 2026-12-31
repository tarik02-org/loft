import { CredentialRef } from "@loft/domain/Credential";
import { levelNamed } from "@loft/domain/Level";
import type { Line, Own, Thing, Word } from "@loft/domain/Permission";
import type { Holding } from "@loft/domain/Policy";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";

import { Catalog } from "../../src/catalog/Catalog.ts";

// What agents may do in a test, in lines.

export const ofOwn = (what: Own, word: Word, target?: string): Line => ({
  thing: { _tag: "Own", what, ...(target === undefined ? {} : { target }) },
  word,
});
export const ofTool = (tool: string, word: Word, target?: string): Line => ({
  thing: { _tag: "Tool", tool, ...(target === undefined ? {} : { target }) },
  word,
});
export const ofSet = (set: string, word: Word): Line => ({ thing: { _tag: "Set", set }, word });
export const ofTools = (category: Extract<Thing, { readonly _tag: "Tools" }>["category"], word: Word): Line => ({
  thing: { _tag: "Tools", category },
  word,
});
export const ofCredential = (ref: string, word: Word): Line => ({
  thing: { _tag: "Credential", ref: CredentialRef.make(ref) },
  word,
});
/** A key for one of the things that it is used for. */
export const ofKey = (
  ref: CredentialRef,
  role: NonNullable<Extract<Thing, { readonly _tag: "Credential" }>["role"]>,
  word: Word,
): Line => ({ thing: { _tag: "Credential", ref, role }, word });
/** Nothing is asked. */
export const EVERYTHING: ReadonlyArray<Line> = levelNamed([], "full").lines;
/** Each credential of a store may be used and seen, and new ones are kept. */
export const FREE_CREDENTIALS: ReadonlyArray<Line> = [
  ofCredential("loft/*", "allow"),
  ofOwn("credentials.see", "allow"),
  ofOwn("credentials.add", "allow"),
];

/** Has a place say this and nothing else, whatever it said before. */
export const placeSays = Effect.fnUntraced(function* (holding: Holding, ...lines: ReadonlyArray<Line>) {
  const catalog = yield* Catalog;
  const name = `of ${Object.values(holding).join(" ")}`;
  const before = (yield* catalog.policies).find(({ holds }) => holds.some((one) => Equal.equals(one, holding)));
  const wanted = { name, lines, holds: [holding] };
  yield* before === undefined ? catalog.createPolicy(wanted) : catalog.updatePolicy(before.id, wanted);
});
export const zoneSays = (
  zoneId: Extract<Holding, { readonly _tag: "Zone" }>["zoneId"],
  ...lines: ReadonlyArray<Line>
) => placeSays({ _tag: "Zone", zoneId }, ...lines);
export const projectSays = (
  projectId: Extract<Holding, { readonly _tag: "Project" }>["projectId"],
  ...lines: ReadonlyArray<Line>
) => placeSays({ _tag: "Project", projectId }, ...lines);
export const everywhereSays = (...lines: ReadonlyArray<Line>) => placeSays({ _tag: "Everywhere" }, ...lines);

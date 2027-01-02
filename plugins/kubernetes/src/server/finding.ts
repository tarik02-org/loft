import * as Effect from "effect/Effect";

import type { ClusterRefusal } from "./api/refusal.ts";
import { refusal } from "./api/refusal.ts";
import { fullNameOf, meantBy, ofManifest, similarTo } from "./api/discovery.ts";
import type { KindOf } from "./api/discovery.ts";
import { isName } from "./api/ClusterApi.ts";
import type { Reached } from "./Clusters.ts";
import type { Ref } from "./object.ts";

// What agents mean by the words that they write.

/** Of the kinds that are there; asked anew for one that is not, which may have come since. */
const among = Effect.fnUntraced(function* <A>(
  { kinds, freshKinds }: Reached,
  find: (all: ReadonlyArray<KindOf>) => ReadonlyArray<A>,
) {
  const known = yield* kinds;
  const found = find(known);
  return found.length > 0 ? { found, all: known } : yield* Effect.map(freshKinds, (all) => ({ found: find(all), all }));
});

export const kindMeant = Effect.fn("kindMeant")(function* (
  reached: Reached,
  word: string,
): Effect.fn.Return<KindOf, ClusterRefusal> {
  const { found, all } = yield* among(reached, (kinds) => meantBy(kinds, word));
  const [first, ...others] = found;
  const { name } = reached.cluster;
  if (first === undefined) {
    const similar = similarTo(all, word);
    return yield* refusal(
      "Missing",
      `${name} has no kind ${word}.${similar.length === 0 ? " `list` with `CustomResourceDefinition` has the custom ones." : ` There are: ${similar.join(", ")}`}`,
    );
  }
  return others.length === 0
    ? first
    : yield* refusal("Invalid", `Several kinds are called ${word}. Say one of: ${found.map(fullNameOf).join(", ")}`);
});

/** Nothing where the cluster has no such kind. */
export const kindOfManifest = (reached: Reached, apiVersion: string, kind: string) =>
  Effect.map(
    among(reached, (kinds) => [ofManifest(kinds, apiVersion, kind)].filter((one) => one !== undefined)),
    ({ found }) => found[0],
  );

/** One by its parts, as far as they fit to each other. */
export const refTo = Effect.fnUntraced(function* (
  kind: KindOf,
  name: string,
  namespace: string | undefined,
): Effect.fn.Return<Ref, ClusterRefusal> {
  if (!isName(name) || (namespace !== undefined && !isName(namespace))) {
    return yield* refusal("Invalid", `${[namespace, name].filter(Boolean).join("/")} is no name of a resource`);
  }
  if (!kind.isNamespaced) {
    return { kind, name, namespace: undefined };
  }
  return namespace === undefined
    ? yield* refusal("Invalid", `Say the \`namespace\` of ${kind.kind} ${name}`)
    : { kind, name, namespace };
});

export interface Meant {
  readonly kind: string;
  readonly name: string;
  readonly namespace?: string | undefined;
}
/** The one that is meant where one may leave it out to mean all. Half of it means neither. */
export const oneOf = ({ kind, name, namespace }: Partial<Meant>): Effect.Effect<Meant | undefined, ClusterRefusal> => {
  if (kind === undefined && name === undefined) {
    return Effect.undefined;
  }
  return kind === undefined || name === undefined
    ? Effect.fail(refusal("Invalid", "Say both `kind` and `name` for one resource, or neither of them for all"))
    : Effect.succeed({ kind, name, namespace });
};
export const meant = Effect.fn("meant")(function* (reached: Reached, { kind, name, namespace }: Meant) {
  return yield* refTo(yield* kindMeant(reached, kind), name, namespace);
});

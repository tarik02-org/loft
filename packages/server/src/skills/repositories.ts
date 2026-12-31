import * as Skill from "@loft/domain/Skill";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as RcMap from "effect/RcMap";
import * as Schema from "effect/Schema";

import { GitRemotes } from "../git/GitRemotes.ts";
import { foldersOf } from "./folders.ts";

/** For as long as somebody may take to choose a folder. */
const KEPT = Duration.minutes(5);
/** Of branches, and of tags. One beyond that can still be named in an address. */
const MOST_REFS = 5000;

type Where = Omit<Skill.RepositoryPlace, "_tag" | "folder">;

const isRef = Schema.is(Skill.RepositoryRef);
const { compare } = new Intl.Collator("en", { numeric: true });

/**
 * Repositories that somebody looks for skills in. Who has chosen a folder looks into it next, so what was fetched for the
 * one is there for the other: only of the repository that was asked for last, and only as long as it has not changed.
 */
export const makeRepositories = Effect.fn("makeRepositories")(function* () {
  const git = yield* GitRemotes;
  const trees = yield* RcMap.make({
    lookup: (where: Where) => git.tree({ ...where, by: "skills" }),
    idleTimeToLive: KEPT,
  });
  const fetched = (where: Where) =>
    // One that has failed would go on to fail.
    Effect.tapError(RcMap.get(trees, where), () => RcMap.invalidate(trees, where));

  /** What is there now, for as long as the scope is open. */
  const tree = Effect.fnUntraced(function* ({ url, ref, credential }: Where) {
    const where = { url, ref, credential };
    for (const other of yield* RcMap.keys(trees)) {
      if (!Equal.equals(other, where)) {
        yield* RcMap.invalidate(trees, other);
      }
    }
    if (!(yield* RcMap.has(trees, where))) {
      return yield* fetched(where);
    }
    const [kept, latest] = yield* Effect.all([fetched(where), git.latest({ ...where, by: "skills" })], {
      concurrency: "unbounded",
    });
    if (kept.commit === latest) {
      return kept;
    }
    yield* RcMap.invalidate(trees, where);
    return yield* fetched(where);
  });

  return {
    tree,
    refs: Effect.fnUntraced(function* ({ url, credential }: Skill.RepositoryAddress) {
      const { main, branches, tags } = yield* git.refs({ url, credential, by: "skills" });
      const isBranch = new Set(branches);
      return {
        main,
        branches: branches.filter(isRef).slice(0, MOST_REFS),
        // A branch goes before a tag of the same name.
        tags: tags
          .filter((name) => isRef(name) && !isBranch.has(name))
          .toSorted((one, other) => compare(other, one))
          .slice(0, MOST_REFS),
      } satisfies Skill.RepositoryRefs;
    }),
    folders: (where: Where) => Effect.scoped(Effect.map(tree(where), ({ entries }) => foldersOf(entries))),
  };
});

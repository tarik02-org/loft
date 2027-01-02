import { Query } from "@distilled.cloud/core/query";
import { GitHub } from "@distilled.cloud/github/GraphQL";
import type { ItemAt } from "@loft/plugin-coding/contract/Adapters";
import * as JsonText from "@loft/utils/JsonText";
import * as Effect from "effect/Effect";
import { LRUCache } from "lru-cache";

import { placeOf } from "./meant.ts";
import type { Quota } from "./quota.ts";

interface Asked {
  readonly owner: string;
  readonly repo: string;
  readonly commit: string;
  readonly path: string;
}
const readBlob = Query.fn(({ owner, repo, commit, path }: Asked) =>
  GitHub.repository({ owner, name: repo })
    .object({ expression: `${commit}:${path}` })
    .pipe(Query.map(({ oid }) => oid)),
);

export interface Said {
  readonly id: number;
  readonly path: string;
  readonly original_commit_id: string;
}

/** Of how many files with a commit it is kept which contents they have: that never changes. */
const MOST = 2000;

/** Finds which comments are on a picture that is another one by now, as GitHub never says so of files. */
export const makeReplaced = (quota: Quota) => {
  const kept = new LRUCache<string, string>({ max: MOST });

  const blobOf = Effect.fnUntraced(function* (at: ItemAt, commit: string, path: string) {
    const asked = { ...placeOf(at), commit, path };
    const key = JsonText.of([at.address, asked]);
    const known = kept.get(key);
    if (known !== undefined) {
      return known;
    }
    const oid = yield* readBlob(asked);
    if (oid !== null) {
      kept.set(key, oid);
    }
    return oid;
  });

  return Effect.fn("GitHub.replacedPictures")(function* (at: ItemAt, commit: string, comments: ReadonlyArray<Said>) {
    const older = comments.filter(({ original_commit_id: before }) => before !== commit);
    if (older.length === 0 || (yield* quota.isSpent("graphql", at.token))) {
      return new Set<number>();
    }
    const found = yield* Effect.forEach(
      older,
      ({ id, path, original_commit_id: before }) =>
        Effect.all([blobOf(at, before, path), blobOf(at, commit, path)]).pipe(
          Effect.map(([was, is]) => (was === null || was === is ? [] : [id])),
          // Some tokens may read the rest, and not this.
          Effect.orElseSucceed(() => []),
        ),
      { concurrency: 4 },
    );
    return new Set(found.flat());
  });
};

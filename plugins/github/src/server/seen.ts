import { Query } from "@distilled.cloud/core/query";
import { GitHub } from "@distilled.cloud/github/GraphQL";
import type { ItemAt } from "@loft/plugin-coding/contract/Adapters";
import { ForgeProblem } from "@loft/plugin-coding/contract/Forge";
import type { SeenFile } from "@loft/plugin-coding/contract/Forge";
import { upTo } from "@loft/plugin-coding/contract/adapting";
import * as Effect from "effect/Effect";

import { placeOf } from "./meant.ts";

// Only GraphQL knows which files somebody has seen.

interface Asked {
  readonly owner: string;
  readonly name: string;
  readonly number: number;
}
const readId = Query.fn(({ owner, name, number }: Asked) =>
  GitHub.repository({ owner, name })
    .pullRequest({ number })
    .pipe(Query.map((pull) => pull.id)),
);
const mark = Query.fn((input: { readonly pullRequestId: string; readonly path: string }) =>
  GitHub.markFileAsViewed({ input }).pipe(Query.map((done) => done.clientMutationId)),
);
const unmark = Query.fn((input: { readonly pullRequestId: string; readonly path: string }) =>
  GitHub.unmarkFileAsViewed({ input }).pipe(Query.map((done) => done.clientMutationId)),
);

const askedOf = (at: ItemAt) => {
  const { owner, repo: name } = placeOf(at);
  return { owner, name, number: at.number };
};

export const readSeen = (at: ItemAt) => {
  const { owner, name, number } = askedOf(at);
  const files = Query.items(
    GitHub.repository({ owner, name })
      .pullRequest({ number })
      .files({ first: 100 })
      .pipe(Query.map((file) => ({ path: file.path, state: file.viewerViewedState }))),
  );
  return Effect.map(upTo(files), (all) =>
    all.flatMap(({ path, state }): ReadonlyArray<SeenFile> =>
      state === "UNVIEWED" ? [] : [{ path, seen: state === "VIEWED" ? "seen" : "changed" }],
    ),
  );
};

export const markSeen = Effect.fn("GitHub.markSeen")(function* (
  at: ItemAt,
  { path, isSeen }: { readonly path: string; readonly isSeen: boolean },
) {
  const pullRequestId = yield* readId(askedOf(at));
  if (pullRequestId === null) {
    return yield* new ForgeProblem({ reason: { _tag: "Missing" }, detail: "GitHub has no such pull request" });
  }
  yield* (isSeen ? mark : unmark)({ pullRequestId, path });
  return undefined;
});

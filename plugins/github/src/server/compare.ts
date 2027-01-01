import * as Git from "@distilled.cloud/github/git";
import * as Repos from "@distilled.cloud/github/repos";
import type { ItemAt, PullRequests } from "@loft/plugin-coding/contract/Adapters";
import type { CommitRange, PullFile } from "@loft/plugin-coding/contract/Forge";
import { LARGEST_FILE } from "@loft/plugin-coding/contract/adapting";
import { createPatch, OMIT_HEADERS } from "diff";
import * as Effect from "effect/Effect";

import { fileOf, placeOf } from "./meant.ts";

/** GitHub's comparison lists at most this many files. */
const FILES = 300;

const treeAt = Effect.fnUntraced(function* (at: ItemAt, commit: string) {
  const { tree, truncated } = yield* Git.getTree({ ...placeOf(at), tree_sha: commit, recursive: "1" });
  const paths = new Map(tree.filter(({ type }) => type !== "tree").map((file) => [file.path, file]));
  return { paths, truncated };
});

const changes = (path: string, before: string | null, after: string | null) => {
  const patch =
    before === null || after === null
      ? undefined
      : createPatch(path, before, after, undefined, undefined, {
          context: 3,
          headerOptions: OMIT_HEADERS,
          maxEditLength: 1000,
        });
  return patch === undefined
    ? { patch: null, added: null, removed: null }
    : { patch: patch || null, added: patch.match(/^\+/gm)?.length ?? 0, removed: patch.match(/^-/gm)?.length ?? 0 };
};

export const compare = Effect.fn("GitHub.compare")(function* (
  at: ItemAt,
  { before, after }: CommitRange,
  read: PullRequests["file"],
) {
  const result = yield* Repos.compareCommits({ ...placeOf(at), basehead: `${before}...${after}`, per_page: 1 }).pipe(
    Effect.catchTag("NotFound", () => Effect.undefined),
  );
  if (result && result.merge_base_commit.sha === before && result.files !== undefined) {
    return {
      files: result.files.map((file) => ({ ...fileOf(file), commit: file.status === "removed" ? before : after })),
      isCut: result.files.length >= FILES,
    };
  }

  // REST compares from the common ancestor. After a force push that leaves out everything undone.
  const [old, now] = yield* Effect.all([treeAt(at, before), treeAt(at, after)], { concurrency: 2 });
  const paths = [...new Set([...old.paths.keys(), ...now.paths.keys()])].filter((path) => {
    const one = old.paths.get(path);
    const two = now.paths.get(path);
    if ((!one && old.truncated) || (!two && now.truncated)) {
      return false;
    }
    return one?.sha !== two?.sha || one?.mode !== two?.mode;
  });

  const text = Effect.fnUntraced(function* (entry: Git.GitTreeTreeItem | undefined, commit: string) {
    if (!entry) {
      return "";
    }
    if (entry.type !== "blob" || (entry.size ?? 0) > LARGEST_FILE) {
      return null;
    }
    const whole = yield* read({ ...at, path: entry.path, blob: entry.sha, commit });
    return whole._tag === "Text" ? whole.text : null;
  });

  const files = yield* Effect.forEach(
    paths.toSorted().slice(0, FILES),
    (path) =>
      Effect.gen(function* () {
        const one = old.paths.get(path);
        const two = now.paths.get(path);
        const [left, right] = yield* Effect.all([text(one, before), text(two, after)]);
        return {
          path,
          from: null,
          kind: !one ? "Added" : !two ? "Deleted" : "Modified",
          commit: two ? after : before,
          ...changes(path, left, right),
        } satisfies PullFile;
      }),
    { concurrency: 4 },
  );
  return { files, isCut: old.truncated || now.truncated || paths.length > FILES };
});

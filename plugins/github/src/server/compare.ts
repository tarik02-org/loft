import * as Git from "@distilled.cloud/github/git";
import * as Pulls from "@distilled.cloud/github/pulls";
import * as Repos from "@distilled.cloud/github/repos";
import type { ItemAt, PullRequests } from "@loft/plugin-coding/contract/Adapters";
import type { CommitRange, PullFile } from "@loft/plugin-coding/contract/Forge";
import { LARGEST_FILE, upTo } from "@loft/plugin-coding/contract/adapting";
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

/**
 * Where two branches parted; nothing if GitHub does not have one of them any more. It is asked for a page past the
 * files, which are not wanted.
 */
export const forkOf = (at: ItemAt, base: string, head: string) =>
  Repos.compareCommits({ ...placeOf(at), basehead: `${base}...${head}`, per_page: 1, page: 2 }).pipe(
    Effect.map((compared): string | undefined => compared.merge_base_commit.sha),
    Effect.catchTag(["NotFound", "UnprocessableEntity"], () => Effect.undefined),
  );

/** Where a pull request begins, if the account may read code too: its files are there without that. */
const beginOf = (at: ItemAt) =>
  Pulls.get({ ...placeOf(at), pull_number: at.number }).pipe(
    Effect.flatMap(({ base, head }) => forkOf(at, base.sha, head.sha)),
    Effect.orElseSucceed(() => undefined),
  );

export const readFiles = Effect.fn("GitHub.files")(function* (at: ItemAt) {
  const [files, before] = yield* Effect.all(
    [upTo(Pulls.listFiles.items({ ...placeOf(at), pull_number: at.number, per_page: 100 })), beginOf(at)],
    { concurrency: 2 },
  );

  return files.map((file) => fileOf(file, before));
});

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
      files: result.files.map((file) => ({
        ...fileOf(file, before),
        commit: file.status === "removed" ? before : after,
      })),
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
          before,
          ...changes(path, left, right),
        } satisfies PullFile;
      }),
    { concurrency: 4 },
  );
  return { files, isCut: old.truncated || now.truncated || paths.length > FILES };
});

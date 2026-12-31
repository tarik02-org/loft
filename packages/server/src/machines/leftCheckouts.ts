import type { ProviderError } from "@loft/plugin/server/EnvironmentProvider";
import { SAFE_GIT } from "@loft/plugin/server/Checkouts";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

import type { LeftCheckout } from "../environments/LeftCheckout.ts";
import { onFiles } from "../environments/onFiles.ts";
import type { Workplace } from "../environments/workplaces.ts";

const AT_ONCE = 4;
/** A machine that is to sleep does not wait longer for this. */
const PATIENCE = Duration.seconds(30);
/** The most commits that are listed, each with its parents, so that all of it fits into what a workplace reads. */
const MOST_COMMITS = 40;
const GIT = ["env", "LC_ALL=C", "GIT_TERMINAL_PROMPT=0", ...SAFE_GIT];
/** Of branches, of what is checked out in any worktree, and of what is stashed. */
const LISTING = [
  "rev-list",
  "--topo-order",
  "--parents",
  `--max-count=${MOST_COMMITS}`,
  "--exclude=refs/tags/*",
  "--all",
  "--not",
  "--remotes",
];

/** Reads commits with their parents, a line for each, and answers with those that are no parent of another. */
export function lastCommitsIn(printed: string): ReadonlyArray<string> {
  const lines = printed
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => line.split(" "));
  const parents = new Set(lines.flatMap(([, ...others]) => others));
  return lines.flatMap(([commit]) => (commit === undefined || parents.has(commit) ? [] : [commit]));
}

/** As git says it itself: a program that is not there is not found either, and that says nothing of the checkout. */
const isGone = ({ exitCode, error }: { readonly exitCode: number; readonly error: string }) =>
  exitCode === 128 && /^fatal: (?:cannot change to .*: No such file or directory|not a git repository)/m.test(error);

/** Whether something of it is only there. */
export const hasWork = ({ hasChanges, commits, hasNoRemote }: LeftCheckout): boolean =>
  hasChanges || commits.length > 0 || hasNoRemote === true;

const TEMPORARY = ["/tmp", "/private/tmp", "/var/tmp", "/private/var/tmp", "/var/folders", "/private/var/folders"];
/** Whether a folder is among those that are thrown away. Some have homes there. */
const isTemporary = (path: string, home: string): boolean =>
  !PosixPath.isWithin(path, home) && TEMPORARY.some((folder) => PosixPath.isWithin(path, folder));

/** One that git says nothing of is left out: nobody knows then what is there. */
const lookAt = Effect.fnUntraced(function* (at: Workplace, path: string) {
  const git = (...argv: ReadonlyArray<string>) => at.run([...GIT, "-C", path, ...argv], PATIENCE);
  const nothing = [{ path, hasChanges: false, commits: [] }];
  if (isTemporary(path, at.pathOf("~"))) {
    return nothing;
  }
  const status = yield* git("status", "--porcelain");
  if (status.exitCode !== 0) {
    return isGone(status) ? nothing : [];
  }
  const remotes = yield* git("remote");
  if (remotes.exitCode === 0 && remotes.text === "") {
    // There is nowhere to push to.
    return [{ path, hasChanges: false, commits: [], hasNoRemote: true as const }];
  }
  const { exitCode, text } = yield* git(...LISTING);
  const isWhole = exitCode === 0 && text.split("\n").length <= MOST_COMMITS;
  return isWhole ? [{ path, hasChanges: status.text !== "", commits: lastCommitsIn(text) }] : [];
});

/** Where a path leads; nothing if it leads nowhere. */
const realPath = ({ files }: Workplace, path: string) =>
  onFiles((context) => files.canonicalPath(path, context)).pipe(Effect.catchTag("FileFailed", () => Effect.undefined));

/** Says where those are that have something to lose, as nobody can ask that of a machine that sleeps. */
const withPlaces = Effect.fnUntraced(function* (
  at: Workplace,
  all: ReadonlyArray<LeftCheckout>,
  folders: ReadonlyArray<string>,
) {
  if (!all.some(hasWork)) {
    return all;
  }
  const kept = yield* Effect.forEach(folders, (folder) =>
    Effect.map(realPath(at, at.pathOf(folder)), (path) => ({ folder, path })),
  );
  return yield* Effect.forEach(
    all,
    Effect.fnUntraced(function* (one): Effect.fn.Return<LeftCheckout> {
      const real = hasWork(one) ? yield* realPath(at, one.path) : undefined;
      if (real === undefined) {
        return one;
      }
      const around = kept.filter(({ path }) => path !== undefined && PosixPath.isWithin(real, path));
      return { ...one, place: { path: real, folders: around.map(({ folder }) => folder) } };
    }),
  );
});

/** What is only there in these checkouts, for a machine with these folders. Nothing if that cannot be known soon: it is in the way of nothing. */
export const lookAtCheckouts = (
  open: Effect.Effect<Workplace, ProviderError, Scope.Scope>,
  paths: ReadonlyArray<string>,
  folders: ReadonlyArray<string>,
): Effect.Effect<ReadonlyArray<LeftCheckout> | null> =>
  paths.length === 0
    ? Effect.succeed([])
    : open.pipe(
        Effect.flatMap((at) =>
          Effect.forEach(paths, (path) => lookAt(at, path), { concurrency: AT_ONCE }).pipe(
            Effect.flatMap((found) => withPlaces(at, found.flat(), folders)),
          ),
        ),
        Effect.scoped,
        Effect.timeout(PATIENCE),
        Effect.catchTags({
          ProviderError: (error) => Effect.as(Effect.logDebug(NOT_LOOKED, { error }), null),
          TimeoutError: () => Effect.as(Effect.logDebug(NOT_LOOKED), null),
        }),
      );
const NOT_LOOKED = "It was not looked at the checkouts of a machine that goes to sleep";

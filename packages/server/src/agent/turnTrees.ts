import type { Environment } from "@loft/domain/Environment";
import type { TurnFile } from "@loft/domain/Thread";
import { SAFE_GIT } from "@loft/plugin/server/Checkouts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

import type { EnvironmentPrograms, Printed } from "../environments/EnvironmentPrograms.ts";

const GIT = [
  ...SAFE_GIT,
  "-c",
  "core.hooksPath=/dev/null",
  "-c",
  "core.splitIndex=false",
  "-c",
  "core.bigFileThreshold=2m",
];
const env = { GIT_NO_LAZY_FETCH: "1", GIT_NO_REPLACE_OBJECTS: "1", GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" };
const timeout = Duration.seconds(3);
const TREE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

// Keep Git's stat cache and tracked exceptions to ignore rules, but never let add write the real index or run filters.
const SNAPSHOT = `
set -e
prefix=$("$@" rev-parse --show-prefix)
index=$("$@" rev-parse --git-path index)
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
trap 'exit 1' HUP INT TERM
export GIT_INDEX_FILE="$tmp/index"
if [ -f "$index" ]; then cp -p -- "$index" "$GIT_INDEX_FILE"; fi
"$@" config --name-only --get-regexp '^filter\\..*\\.(process|clean|required)$' > "$tmp/filters" || [ "$?" = 1 ]
while IFS= read -r key; do
  set -- "$@" -c "$key="
done < "$tmp/filters"
"$@" add -A -- .
if [ -n "$prefix" ]; then
  "$@" ls-files -z -- . > "$tmp/files"
  if [ ! -s "$tmp/files" ]; then
    "$@" read-tree --empty
    prefix=
  fi
fi
"$@" write-tree --prefix="$prefix"
`;

export const snapshot = (
  programs: EnvironmentPrograms["Service"],
  environment: Environment,
  cwd: string,
): Effect.Effect<string | undefined> =>
  programs.print(environment, ["sh", "-c", SNAPSHOT, "sh", ...GIT], { cwd, env, timeout, maxSize: 128 }).pipe(
    Effect.map(({ exitCode, text, isCut }) => {
      const tree = text.trim();
      return exitCode === 0 && !isCut && TREE.test(tree) ? tree : undefined;
    }),
    Effect.orElseSucceed(() => undefined),
  );

// With -z, raw records (kind, path) and counts end in a double NUL. A change of type has two patches.
function filesOf({ text, isCut }: Printed): ReadonlyArray<TurnFile> | undefined {
  const end = text.indexOf("\0\0");
  if (end < 0) {
    return text === "" ? [] : undefined;
  }
  const records = text.slice(0, end).split("\0");
  const count = records.length / 3;
  if (!Number.isInteger(count)) {
    return undefined;
  }

  const patches = text.slice(end + 2).split(/(?<=\n)(?=diff --git )/);
  const files: Array<TurnFile> = [];
  let next = 0;
  for (let i = 0; i < count; i++) {
    const kind = records[i * 2];
    const path = records[i * 2 + 1];
    const counts = records[count * 2 + i];
    if (!kind || !path || !counts) {
      return undefined;
    }
    const [added, removed] = counts.split("\t", 2);

    const first = next;
    next += kind.endsWith(" T") ? 2 : 1;
    const patch = patches.slice(first, next).join("");
    const isTooLong = next > patches.length || (isCut && next === patches.length) || patch.length > 128 * 1024;
    files.push({
      path,
      added: Number(added) || 0,
      removed: Number(removed) || 0,
      text: isTooLong ? "" : patch.replaceAll("\0", "�"),
      isTooLong,
    });
  }
  return files;
}

export const changes = Effect.fn("turnTrees.changes")(
  function* (programs: EnvironmentPrograms["Service"], environment: Environment, cwd: string, start: string) {
    const end = yield* snapshot(programs, environment, cwd);
    if (end === undefined || !TREE.test(start)) {
      return undefined;
    }
    if (start === end) {
      return [];
    }
    const diff = yield* programs.print(
      environment,
      [
        ...GIT,
        "diff",
        "--no-color",
        "--no-ext-diff",
        "--no-textconv",
        "--no-renames",
        "--no-relative",
        "--submodule=short",
        "--raw",
        "--numstat",
        "-z",
        "--unified=3",
        start,
        end,
        "--",
      ],
      { cwd, env, timeout, maxSize: 1024 * 1024 },
    );
    return diff.exitCode === 0 ? filesOf(diff) : undefined;
  },
  Effect.orElseSucceed(() => undefined),
);

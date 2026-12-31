import { settingsFor } from "./cloning.ts";
import type { Login } from "./cloning.ts";

// The programs with which commits go between a checkout and its host. While Git has the login, it does not read what the
// checkout has set: hooks, `core.sshCommand`, `url.*.insteadOf` and the like can be anybody's. It works in an empty
// folder of its own then, which borrows the objects of the checkout. What changes in the checkout itself is done by
// another Git without the login.

/** What each of these begins with: `alone` is Git with the login. `$1` is the checkout. */
const ALONE = `
set -f
cd -- "$1" || exit
username=$LOFT_GIT_USERNAME password=$LOFT_GIT_PASSWORD
unset LOFT_GIT_USERNAME LOFT_GIT_PASSWORD
full() { case $1 in /*) printf '%s' "$1" ;; *) printf '%s/%s' "$PWD" "$1" ;; esac; }
objects=$(git rev-parse --git-path objects) || exit
objects=$(full "$objects")
shallow=$(full "$(git rev-parse --git-path shallow)")
format=$(git rev-parse --show-object-format 2> /dev/null) || format=sha1
[ "$format" != sha1 ] || format=
bare=$(mktemp -d) || exit
trap 'rm -rf -- "$bare"' EXIT
trap 'exit 1' HUP INT TERM
GIT_DEFAULT_REF_FORMAT=files git init --quiet --bare --template= \${format:+--object-format="$format"} "$bare" || exit
git for-each-ref --format='%(objectname)' | sort -u | awk '{ print $1 " refs/have/" NR }' > "$bare/packed-refs"
[ ! -f "$shallow" ] || cp -- "$shallow" "$bare/shallow"
alone() {
  (
    cd -- "$bare" || exit
    LOFT_GIT_USERNAME=$username LOFT_GIT_PASSWORD=$password GIT_DIR=$bare GIT_OBJECT_DIRECTORY=$objects git "$@"
  )
}
`;

/**
 * Of a login that is used so, beside `settingsFor`. Tidying up would throw away what only the checkout knows that it
 * needs, as that has other branches.
 */
const APART = ["core.hooksPath=/dev/null", "gc.auto=0", "maintenance.auto=false"].flatMap((one) => ["-c", one]);

/**
 * Brings what the host at `$2` has on its branches, or on those of `$4` and those that the checkout knows, and says which
 * commit each is at. `$3` is what the checkout calls the host, if it does: what it knows of the branches there is of now
 * then.
 */
const FETCH = `
${ALONE}
remote=$2 name=$3 only=$4
shift 4
refs='+refs/heads/*:refs/heads/*'
if [ -n "$only" ]; then
  listed=$(alone "$@" ls-remote --quiet --heads -- "$remote") || exit
  refs=$({
    printf 'refs/heads/%s\\n' $only
    [ -z "$name" ] || git for-each-ref --format='refs/heads/%(refname:lstrip=3)' "refs/remotes/$name/"
    echo
    printf '%s\\n' "$listed"
  } | awk 'isThere { if ($2 in wanted) print "+" $2 ":" $2; next } /^$/ { isThere = 1; next } { wanted[$1] = 1 }')
fi
if [ -n "$refs" ]; then
  alone "$@" fetch --progress --no-recurse-submodules -- "$remote" $refs || exit
fi
[ ! -f "$shallow" ] || [ ! -f "$bare/shallow" ] || cp -- "$bare/shallow" "$shallow" || exit
if [ -n "$name" ]; then
  {
    alone for-each-ref --format="update refs/remotes/$name/%(refname:lstrip=2) %(objectname)" refs/heads
    {
      git for-each-ref --format='%(refname)' refs/tags
      echo
      alone for-each-ref --format='create %(refname) %(objectname)' refs/tags
    } | awk 'isNew { if (!($2 in there)) print; next } /^$/ { isNew = 1; next } { there[$1] = 1 }'
  } | git update-ref --stdin || exit
fi
if [ -n "$only" ]; then
  printf '%s\\n' "$listed"
else
  alone for-each-ref --format='%(objectname)%09%(refname)' refs/heads
fi
`;

/**
 * Sets the branch `$5` on the host to the commit `$6`, or deletes it without one, if it is at `$7` still, or not there
 * where that is empty. The branch `$4` of the checkout belongs to it from then on, if it belonged to none.
 */
const PUSH = `
${ALONE}
remote=$2 name=$3 branch=$4 target=$5 commit=$6 was=$7
shift 7
alone "$@" push --porcelain --no-follow-tags --no-signed --recurse-submodules=no \\
  "--force-with-lease=refs/heads/$target:$was" -- "$remote" "$commit:refs/heads/$target" || exit
[ -n "$name" ] || exit 0
if [ -z "$commit" ]; then
  git update-ref -d "refs/remotes/$name/$target"
else
  git update-ref "refs/remotes/$name/$target" "$commit"
  if [ -n "$branch" ] && ! git config "branch.$branch.merge" > /dev/null; then
    git config "branch.$branch.remote" "$name"
    git config "branch.$branch.merge" "refs/heads/$target"
  fi
fi
exit 0
`;

interface At {
  /** The folder of the checkout. One that is no full path starts at the home folder. */
  readonly path: string;
  /** The address of the repository on its host. */
  readonly remote: string;
  /** What the checkout calls it. */
  readonly name: string | undefined;
  readonly login: Login;
}

const withLogin = (script: string, { path, remote, name = "", login }: At, args: ReadonlyArray<string>) => {
  const { settings, env } = settingsFor({ remote, login, agent: undefined });
  return { argv: ["sh", "-c", script, "sh", path, remote, name, ...args, ...settings, ...APART], env };
};

/** Without `only`, all branches are brought. */
export const fetching = (at: At, only: ReadonlyArray<string> | undefined) =>
  withLogin(FETCH, at, [only === undefined ? "" : only.join(" ")]);

export interface Pushed {
  /** The branch of the checkout. */
  readonly branch: string | undefined;
  /** The one on the host. */
  readonly target: string;
  /** What it is set to; it is deleted without it. */
  readonly commit: string | undefined;
  /** Where it is now; nothing while it is not there. */
  readonly was: string | undefined;
}
export const pushing = (at: At, { branch = "", target, commit = "", was = "" }: Pushed) =>
  withLogin(PUSH, at, [branch, target, commit, was]);

const HEADS = "refs/heads/";
/** Reads which commit each branch on the host is at. */
export const headsIn = (printed: string): ReadonlyMap<string, string> =>
  new Map(
    printed.split("\n").flatMap((line) => {
      const [commit = "", ref = ""] = line.split("\t");
      return ref.startsWith(HEADS) ? [[ref.slice(HEADS.length), commit] as const] : [];
    }),
  );

/** Why the host did not take a branch, as `git push --porcelain` says it: `[remote rejected] (protected branch)`. */
export const rejectedIn = (printed: string): string | undefined => /^!\t[^\t]*\t(.*)$/m.exec(printed)?.[1];

/** Whether a push failed as the checkout does not have what it would send. */
export const lacksFiles = (why: string): boolean => /^unable to read [\da-f]{40,}$/m.test(why);

const plainly = (script: string, ...args: ReadonlyArray<string>) => ({
  argv: ["sh", "-c", script, "sh", ...args],
  env: { LC_ALL: "C", GIT_TERMINAL_PROMPT: "0" },
});

const LOOK = `
cd -- "$1" || exit
top=$(git rev-parse --show-toplevel) || exit
cd -- "$top" || exit
printf 'top\\t%s\\n' "$top"
current=$(git symbolic-ref --quiet --short HEAD)
printf 'current\\t%s\\n' "$current"
printf 'commit\\t%s\\n' "$(git rev-parse --quiet --verify "\${2:+refs/heads/}\${2:-HEAD}^{commit}")"
printf 'isShallow\\t%s\\n' "$(git rev-parse --is-shallow-repository)"
git config --get-regexp '^remote\\..*\\.(url|fetch)$' | sed 's/^/config /'
[ -z "\${2:-$current}" ] || git config --get-regexp "^branch\\..*\\.(remote|merge)$" | sed 's/^/config /'
hook=$(git rev-parse --git-path hooks/pre-push)
[ ! -x "$hook" ] || echo hook
[ ! -f .gitmodules ] || git config --file .gitmodules --get-regexp '\\.path$' | sed 's/^[^ ]* /submodule	/'
if git grep --quiet -e filter=lfs -- .gitattributes '*/.gitattributes' && ! git config filter.lfs.smudge > /dev/null; then
  echo lfs
fi
exit 0
`;
/** Says how a checkout is, and where the branch is in it, or what is checked out without one. */
export const looking = (path: string, branch: string | undefined) => plainly(LOOK, path, branch ?? "");

export interface Looked {
  readonly top: string;
  readonly current: string | undefined;
  /** Of the branch that was asked for; nothing if that is not there, or has no commit yet. */
  readonly commit: string | undefined;
  readonly isShallow: boolean;
  readonly remotes: ReadonlyArray<{ readonly name: string; readonly url: string; readonly hasAll: boolean }>;
  /** What a branch belongs to: the name of a remote, and the branch there. */
  readonly upstreamOf: (branch: string) => { readonly remote: string; readonly branch: string } | undefined;
  readonly hasHook: boolean;
  readonly submodules: ReadonlyArray<string>;
  /** Whether large files are only pointers, as the program for them is not set up. */
  readonly lacksLfs: boolean;
}
export function lookedIn(printed: string): Looked {
  const lines = printed.split("\n");
  const said = (key: string) =>
    lines.flatMap((line) => (line.startsWith(`${key}\t`) ? [line.slice(key.length + 1)] : []));
  const one = (key: string) => said(key)[0] || undefined;
  const config = lines.flatMap((line) => {
    const [, section = "", name = "", key = "", value = ""] =
      /^config (remote|branch)\.(.*)\.(url|fetch|remote|merge) (.*)$/.exec(line) ?? [];
    return section === "" ? [] : [{ section, name, key, value }];
  });
  const valueOf = (section: string, name: string, key: string) =>
    config.find((each) => each.section === section && each.name === name && each.key === key)?.value;
  return {
    top: one("top") ?? "",
    current: one("current"),
    commit: one("commit"),
    isShallow: one("isShallow") === "true",
    remotes: config.flatMap(({ section, name, key, value: url }) =>
      section === "remote" && key === "url"
        ? [{ name, url, hasAll: valueOf("remote", name, "fetch")?.includes("*") === true }]
        : [],
    ),
    upstreamOf: (branch) => {
      const [remote, merge] = [valueOf("branch", branch, "remote"), valueOf("branch", branch, "merge")];
      return remote === undefined || merge?.startsWith(HEADS) !== true
        ? undefined
        : { remote, branch: merge.slice(HEADS.length) };
    },
    hasHook: lines.includes("hook"),
    submodules: said("submodule"),
    lacksLfs: lines.includes("lfs"),
  };
}

/** The most commits that are looked at. */
export const MOST_COMMITS = 1000;

const COMMITS = `
cd -- "$1" || exit
wanted=$(cat)
of() {
  printf '%s\\n' "$wanted" | git -c core.quotePath=false "$@"
}
of log --ignore-missing --stdin --no-show-signature --no-color --max-count=${MOST_COMMITS} --format='commit%x09%s' || exit
of log --ignore-missing --stdin --no-show-signature --no-color --max-count=${MOST_COMMITS} --format= --raw --no-abbrev --no-renames |
  awk -F '\\t' '$1 ~ /^:[0-7]+ 160000 / && !($2 in seen) { seen[$2] = 1; print "submodule\\t" $2 }'
newest=$(printf '%s\\n' "$wanted" | head -n 1)
if git grep --quiet -e filter=lfs "$newest" -- .gitattributes '*/.gitattributes'; then
  of rev-list --ignore-missing --stdin --max-count=${MOST_COMMITS} --objects --missing=allow-any | cut -d ' ' -f 1 |
    git cat-file --batch-check='%(objecttype) %(objectsize) %(objectname)' |
    awk '$1 == "blob" && $2 < 1024 { print $3 }' | git cat-file --batch |
    grep -a '^version https://git-lfs.github.com/spec/v1' > /dev/null && echo lfs
fi
exit 0
`;
/**
 * Says what commits there are of the ones that it reads: `commitsOf`. A clone may lack files, which Git would get one
 * after another as it is asked for them: only those that are there are looked at.
 */
export const listingCommits = (path: string) => {
  const { argv, env } = plainly(COMMITS, path);
  return { argv, env: { ...env, GIT_NO_LAZY_FETCH: "1" } };
};
/** Those that `commit` has and none of the others. */
export const commitsOf = (commit: string, others: Iterable<string>) =>
  [commit, ...Array.from(others, (one) => `^${one}`)].join("\n");

const BEGINNINGS = `
cd -- "$1" || exit
git rev-list --ignore-missing --stdin --max-parents=0
`;
/** Says which commits without one before them there are among those that it reads: `commitsOf`. */
export const listingBeginnings = (path: string) => {
  const { argv, env } = plainly(BEGINNINGS, path);
  return { argv, env: { ...env, GIT_NO_LAZY_FETCH: "1" } };
};

export interface Listed {
  /** Their titles, the newest first. */
  readonly titles: ReadonlyArray<string>;
  /** The paths of the submodules that they change. */
  readonly submodules: ReadonlyArray<string>;
  /** Whether they bring files that Git LFS keeps somewhere else. */
  readonly hasLfs: boolean;
}
export function listedIn(printed: string): Listed {
  const lines = printed.split("\n");
  const said = (key: string) =>
    lines.flatMap((line) => (line.startsWith(`${key}\t`) ? [line.slice(key.length + 1)] : []));
  return { titles: said("commit"), submodules: said("submodule"), hasLfs: lines.includes("lfs") };
}

/** What `moving` ends with if both have commits that the other does not. */
export const APART_BY_NOW = 100;

const MOVE = `
cd -- "$1" || exit
if git rev-parse --quiet --verify HEAD > /dev/null; then
  ! git merge-base --is-ancestor "$2" HEAD || exit 0
  git merge-base --is-ancestor HEAD "$2" || exit ${APART_BY_NOW}
fi
GIT_LFS_SKIP_SMUDGE=1 git merge --quiet --ff-only "$2"
`;
/** Moves what is checked out forward to the commit, with its files. */
export const moving = (path: string, commit: string) => plainly(MOVE, path, commit);

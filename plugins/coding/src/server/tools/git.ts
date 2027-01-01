import type { CallId } from "@loft/domain/CallId";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import * as Plural from "@loft/utils/Plural";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { isFolderName } from "../../Clone.ts";
import { Accounts } from "../../contract/Accounts.ts";
import type { BranchStanding } from "../../contract/Adapters.ts";
import { ForgeProblem } from "../../contract/Forge.ts";
import { Clones } from "../Clones.ts";
import { Repositories } from "../Repositories.ts";
import { MOST_COMMITS } from "../gitApart.ts";
import type { Listed, Pushed } from "../gitApart.ts";
import { makeSyncing, remoteOf } from "../syncing.ts";
import type { Synced } from "../syncing.ts";
import { refused } from "../usable.ts";
import { Cloned, Pulled, PushDone } from "./answers.ts";
import { As, tool } from "./kit.ts";

/** What Git takes for the name of a branch, as far as another one could be meant by it, or something else. */
const Branch = Schema.NonEmptyString.check(
  Schema.isPattern(/^(?!-|refs\/)(?!.*\.\.)[^\s~^:?*[\\]+$/, {
    message: "This is no name of a branch, such as fix-login",
  }),
);

const At = {
  at: Schema.optionalKey(Schema.String.annotate({ description: "The environment, as for `bash`" })),
};
const Checkout = {
  ...At,
  path: Schema.optionalKey(
    Schema.NonEmptyString.annotate({
      description: "The folder of the checkout; the only one of the project without it",
    }),
  ),
  repository: Schema.optionalKey(
    Schema.NonEmptyString.annotate({ description: "`acme/app`, if the checkout has several remotes" }),
  ),
  ...As,
};

const Push = Schema.Struct({
  ...Checkout,
  branch: Schema.optionalKey(Branch.annotate({ description: "The one checked out without it" })),
  to: Schema.optionalKey(Branch.annotate({ description: "What it is called there, if not the same" })),
  force: Schema.optionalKey(
    Schema.Boolean.annotate({ description: "Replaces what is there, if nothing was pushed since this looked" }),
  ),
  delete: Schema.optionalKey(Schema.Boolean.annotate({ description: "Deletes the branch there" })),
});

const PUSH = PluginTool.makeAction({ plugin: "coding", name: "push", does: "push to" });

/** How many commits have their titles on a card. */
const MOST_TITLES = 30;
/** How many plans are kept of calls that nobody has agreed to. */
const MOST_PLANS = 100;

const counted = ({ titles }: Pick<Listed, "titles">) =>
  titles.length >= MOST_COMMITS ? `${MOST_COMMITS} or more commits` : Plural.count(titles.length, "commit");
const shortened = (titles: ReadonlyArray<string>) =>
  titles.length > MOST_TITLES ? [...titles.slice(0, MOST_TITLES), `and ${titles.length - MOST_TITLES} more`] : titles;

const NONE: Listed = { titles: [], submodules: [], hasLfs: false };

/** What a push comes to. It is done as it was planned, or not at all: the host is told where the branch was. */
interface Plan {
  readonly synced: Synced;
  readonly pushed: Pushed;
  readonly comes: Listed;
  /** What the branch has there, and will not have any more. */
  readonly goes: Listed;
  readonly standing: BranchStanding;
  /** Whether the repository has nothing yet. */
  readonly isFirst: boolean;
}

/** What people are asked about it, after "Allow the agent to". */
const doesOf = ({ synced: { repository }, pushed: { target, commit }, comes, goes, isFirst }: Plan): string =>
  commit === undefined
    ? `delete the branch ${target} of ${repository}`
    : isFirst
      ? `make the first push to ${repository}: ${counted(comes)} to ${target}`
      : goes.titles.length > 0
        ? `force-push ${target} of ${repository}`
        : comes.titles.length === 0
          ? `push the new branch ${target} to ${repository}`
          : `push ${counted(comes)} to ${target} of ${repository}`;

const doubtOf = ({ pushed: { commit }, goes }: Plan): string | undefined => {
  if (goes.titles.length === 0) {
    return undefined;
  }
  const titles = shortened(goes.titles).join("; ");
  const isOne = goes.titles.length === 1;
  return commit === undefined
    ? `${counted(goes)} ${isOne ? "is" : "are"} on no other branch there: ${titles}`
    : `${counted(goes)} there ${isOne ? "is" : "are"} replaced: ${titles}`;
};

/** What agents do with commits: between checkouts in their environments and the hosts, as an account. */
export const makeGitTools = Effect.fn("makeGitTools")(function* () {
  const accounts = yield* Accounts;
  const clones = yield* Clones;
  const { using } = yield* Repositories;
  const syncing = yield* makeSyncing();

  /** By their calls: what a person agrees to is what is done, however long they think. */
  const plans = new Map<CallId, Plan>();

  const makePlan = Effect.fnUntraced(function* ({
    at,
    path,
    repository,
    account,
    branch,
    to,
    force = false,
    delete: isDeleted = false,
  }: typeof Push.Type) {
    return yield* using(
      syncing.find({ at, path, repository, account }, isDeleted ? undefined : branch),
      Effect.fnUntraced(function* (synced): Effect.fn.Return<Plan, ForgeProblem> {
        const { looked, accountId } = synced;
        const own = branch ?? looked.current;
        const target = to ?? (isDeleted ? branch : own);
        if (target === undefined) {
          return yield* refused(
            isDeleted
              ? "Say in `branch` which one to delete."
              : "No branch is checked out there. Say which one in `branch`.",
          );
        }
        const heads = yield* syncing.fetch(synced, target);
        const was = heads.get(target);
        const standing = yield* accounts.askRepos(accountId, (repos, host) =>
          repos.branch({ ...host, repository: synced.repository }, target),
        );
        const others = [...heads].flatMap(([name, commit]) => (name === target ? [] : [commit]));
        if (isDeleted) {
          return was === undefined
            ? yield* refused(`${synced.repository} has no branch ${target}.`)
            : {
                synced,
                pushed: { branch: undefined, target, commit: undefined, was },
                comes: NONE,
                goes: yield* syncing.commits(synced, was, others),
                standing,
                isFirst: false,
              };
        }
        const { commit } = looked;
        if (commit === undefined) {
          return yield* refused(
            branch === undefined ? "There is no commit yet to push." : `There is no branch ${branch} in ${looked.top}.`,
          );
        }
        // Another repository may have the same name by now, and all that was ever in this one would be there to read.
        if (heads.size > 0 && (yield* syncing.hasOtherHistory(synced, commit, heads.values()))) {
          return yield* refused(
            `${own ?? "This"} has another history than ${synced.repository}, and all of that would go there with it. Bring only your changes: make a branch from one that ${synced.repository} has, and put them on it as a patch, with \`git diff\` and \`git apply\`. If this checkout is of another repository, say that one in \`repository\`.`,
          );
        }
        const comes =
          was === commit ? NONE : yield* syncing.commits(synced, commit, was === undefined ? others : [was]);
        const goes = was === undefined || was === commit ? NONE : yield* syncing.commits(synced, was, [commit]);
        if (goes.titles.length > 0 && !force) {
          return yield* refused(
            `${target} has ${counted(goes)} there that ${own ?? "it"} does not have here: ${shortened(goes.titles).join("; ")}. Bring them in first, with \`repos__pull\` or a merge. With \`force\` they are replaced.`,
          );
        }
        if (comes.hasLfs) {
          return yield* refused(
            "These commits have files that Git LFS keeps, which this cannot bring there: they would arrive without their content. Tell the person, or push with `git` if it can sign in there itself.",
          );
        }
        return {
          synced,
          pushed: { branch: own, target, commit, was },
          comes,
          goes,
          standing,
          isFirst: heads.size === 0,
        };
      }),
    );
  });
  const planOf = Effect.fnUntraced(function* (input: typeof Push.Type, callId: CallId) {
    const before = plans.get(callId);
    if (before !== undefined) {
      return before;
    }
    const plan = yield* makePlan(input);
    const [oldest] = plans.keys();
    if (plans.size >= MOST_PLANS && oldest !== undefined) {
      plans.delete(oldest);
    }
    plans.set(callId, plan);
    return plan;
  });

  return [
    tool({
      name: "clone",
      category: "write",
      leavable: true,
      description:
        "Clones a repository into a folder of an environment, as the account that sees it. Submodules stay empty: clone each into its folder if you need it.",
      input: Schema.Struct({
        repository: Schema.NonEmptyString.annotate({ description: "`acme/app`" }),
        path: Schema.NonEmptyString.annotate({ description: "The folder that it becomes, such as `~/work/app`" }),
        branch: Schema.optionalKey(Branch.annotate({ description: "The main one without it" })),
        ...At,
        ...As,
      }),
      output: Cloned,
      run: Effect.fnUntraced(function* ({ repository, path, branch, at, account }) {
        const environment = yield* syncing.place(at);
        const full = yield* syncing.fullPath(environment, path);
        const name = PosixPath.name(full);
        if (!isFolderName(name)) {
          return yield* refused(`"${path}" is no folder that a repository could become.`);
        }
        return yield* using(
          syncing.repository(repository, account),
          Effect.fnUntraced(function* ({ account: own, repository: found }) {
            yield* clones
              .clone(
                {
                  environmentId: environment.id,
                  folder: PosixPath.parent(full),
                  name,
                  remote: remoteOf(own, found),
                  ...(branch === undefined ? {} : { branch }),
                },
                [own],
              )
              .pipe(
                Stream.runDrain,
                Effect.catchTag(["CloneProblem", "NotFound", "EnvironmentUnavailable"], (problem) =>
                  problem._tag === "CloneProblem"
                    ? new ForgeProblem({
                        reason: { _tag: problem.reason === "NotFound" ? "Missing" : "Refused" },
                        detail: problem.message,
                      })
                    : new ForgeProblem({ reason: { _tag: "Unavailable" }, detail: problem.message }),
                ),
              );
            const { top, current = null, submodules, lacksLfs } = yield* syncing.look(environment, full);
            return {
              repository: found,
              path: top,
              branch: current,
              ...(submodules.length === 0 ? {} : { submodules }),
              ...(lacksLfs
                ? { notes: ["Its files of Git LFS are only pointers, as `git-lfs` is not set up there."] }
                : {}),
            };
          }),
        );
      }),
    }),
    tool({
      name: "pull",
      category: "write",
      leavable: true,
      description:
        "Fetches all branches of a checkout's repository, and moves the one checked out forward if it has no commits of its own. To merge or rebase, go on with `git` once this has fetched.",
      input: Schema.Struct(Checkout),
      output: Pulled,
      run: Effect.fnUntraced(function* ({ at, path, repository, account }) {
        return yield* using(
          syncing.find({ at, path, repository, account }, undefined),
          Effect.fnUntraced(function* (synced) {
            const { looked } = synced;
            const { current } = looked;
            const upstream = current === undefined ? undefined : looked.upstreamOf(current);
            const target = upstream !== undefined && upstream.remote === synced.name ? upstream.branch : current;
            const heads = yield* syncing.fetch(synced, target);
            const of = { repository: synced.repository, branch: current ?? null };
            const there = target === undefined ? undefined : heads.get(target);
            if (there === undefined) {
              const why =
                target === undefined ? "No branch is checked out." : `${synced.repository} has no branch ${target}.`;
              return { ...of, came: [], stays: `${why} Its other branches were fetched.` };
            }
            const comes = yield* syncing.commits(synced, there, looked.commit === undefined ? [] : [looked.commit]);
            const stays = comes.titles.length === 0 ? undefined : yield* syncing.move(synced, there);
            const notes =
              comes.hasLfs && stays === undefined
                ? ["What came has files of Git LFS, which are only pointers so far: `git lfs pull` gets them."]
                : [];
            return {
              ...of,
              came: shortened(comes.titles),
              ...(stays === undefined ? {} : { stays }),
              ...(comes.submodules.length === 0 ? {} : { submodules: comes.submodules }),
              ...(notes.length === 0 ? {} : { notes }),
            };
          }),
        );
      }),
    }),
    tool({
      name: "push",
      category: "write",
      leavable: true,
      description:
        "Pushes the commits of a branch, to one that is there or a new one. The person is asked before a push to the main or a protected branch, before commits there are replaced, and before a branch is deleted.",
      input: Push,
      output: PushDone,
      asks: {
        action: PUSH,
        of: Effect.fnUntraced(function* (input, { callId }) {
          const plan = yield* planOf(input, callId);
          const { synced, pushed, comes, goes, standing, isFirst } = plan;
          const { target, commit, was } = pushed;
          if (commit !== undefined && commit === was) {
            return [];
          }
          const isDangerous =
            commit === undefined ||
            goes.titles.length > 0 ||
            isFirst ||
            standing.isMain ||
            standing.isProtected !== false;
          const doubt = doubtOf(plan);
          return [
            {
              category: isDangerous ? "dangerous" : "write",
              target: `${synced.repository}:${target}`,
              does: doesOf(plan),
              detail: shortened(comes.titles).join("\n"),
              ...(standing.isMain || standing.isProtected === false
                ? {}
                : {
                    about:
                      standing.isProtected === true
                        ? "The branch is protected."
                        : "Its host doesn't say whether the branch is protected.",
                  }),
              ...(doubt === undefined ? {} : { doubt }),
            },
          ];
        }),
      },
      run: Effect.fnUntraced(function* (input, { callId }) {
        const { synced, pushed, comes } = yield* planOf(input, callId);
        plans.delete(callId);
        const { target, commit, was } = pushed;
        if (commit !== was) {
          yield* syncing.push(synced, pushed);
        }
        return {
          repository: synced.repository,
          branch: target,
          commits: shortened(comes.titles),
          ...(was === undefined ? { isNew: true as const } : {}),
          ...(commit === undefined ? { isDeleted: true as const } : {}),
          ...(comes.submodules.length === 0 ? {} : { submodules: comes.submodules }),
          ...(synced.looked.hasHook && commit !== undefined
            ? { notes: ["Its `pre-push` hook did not run. Run it yourself if it checks something."] }
            : {}),
        };
      }),
    }),
  ];
});

import { ServiceId } from "@loft/domain/Connection";
import { Adapters } from "../contract/Adapters.ts";
import { asSeen } from "../contract/adapting.ts";
import type {
  AddedAndRemoved,
  ForgeAdapter,
  Listing,
  Found,
  MadeRepository,
  NewPicture,
  NewRun,
  Release,
  Review,
  Run,
  Tracking,
  Unplaced,
  UnplacedIssue,
  UnplacedMine,
  UnplacedMyIssue,
} from "../contract/Adapters.ts";
import { ForgeKind, ForgeProblem, MergeMethod, hasFailed, mergedWith } from "../contract/Forge.ts";
import type { Access, Comment, Commit, Person, Pull, PullFile, Stack, Status } from "../contract/Forge.ts";
import type { HostSearch, UnplacedFound } from "../contract/finding.ts";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as JsonText from "@loft/utils/JsonText";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

export const FORGE_ADDRESS = "https://forge.example";
export const FORGE_TOKEN = "forge-token";
const me = { login: "loft", name: null, avatarUrl: null, isBot: false };

export const comment = (id: string, body: string, login = "bob"): Comment => ({
  id,
  author: { ...me, login },
  body,
  at: 0,
  url: null,
});
export const aPull = (number: number, more: Partial<Unplaced<Pull>> = {}): Unplaced<Pull> => ({
  number,
  url: `${FORGE_ADDRESS}/acme/app/pull/${number}`,
  title: `Change ${number}`,
  author: me,
  labels: [],
  createdAt: 0,
  updatedAt: 0,
  state: "open",
  head: `branch-${number}`,
  base: "main",
  body: "",
  commit: "one",
  commits: 1,
  files: 1,
  added: 1,
  removed: 1,
  reviewed: null,
  reviewers: [],
  assignees: [],
  merging: "possible",
  methods: ["squash"],
  checks: [],
  entries: [],
  ...more,
});
/** The stack that one is on top of, with these open ones below it. */
export const stackOn = (number: number, below: ReadonlyArray<number>): Stack => ({
  id: 1,
  position: below.length + 1,
  size: below.length + 1,
  base: "main",
  layers: [...below, number].map((one) => ({
    number: one,
    title: `Change ${one}`,
    state: "open",
    head: `branch-${one}`,
    checked: null,
  })),
});
/** The open one whose branch another goes into. */
const pullBelow = (base: string | undefined) =>
  [...pulls.values()].find(({ state, head }) => state === "open" && head === base);

/** What the accounts of tokens may do in all repositories there; `unknown` while the host does not answer them. */
export const tokens = new Map<string, Access>([[FORGE_TOKEN, "write"]]);
/** Whose token each call came with. */
export const asked: Array<{ readonly what: string; readonly token: string }> = [];
/** What there is on the host, for tests to change. */
export const pulls = new Map<number, Unplaced<Pull>>();

/** What the persons of tokens have to do with, for tests to say. */
export const mine = new Map<string, ReadonlyArray<UnplacedMine>>();
/** The tokens for which it does not look through all of that. */
export const partial = new Set<string>();
/** The same of issues. */
export const myIssues = new Map<string, ReadonlyArray<UnplacedMyIssue>>();
const listingOf = <One>(all: ReadonlyMap<string, ReadonlyArray<One>>, token: Redacted.Redacted) =>
  Effect.sync((): Listing<One> => ({
    items: all.get(Redacted.value(token)) ?? [],
    isPartial: partial.has(Redacted.value(token)),
  }));

/** What each pull request changes. */
export const files = new Map<number, ReadonlyArray<PullFile>>();
/** What reviews came in, and which checks were run again. */
export const reviews: Array<Review> = [];
export const reruns: Array<string> = [];
/** Whom the host takes for nothing, and says so only of reviewers. */
export const STRANGER = "stranger";

const SAID_AS = { approve: "approved", requestChanges: "changesRequested", comment: "commented" } as const;

/** What was merged, and how. */
export const merged: Array<{ readonly number: number; readonly method: MergeMethod }> = [];

/** What happens once the host has merged, and before it answers. */
export const whileMerging: { happens: Effect.Effect<unknown> } = { happens: Effect.void };

export const commits = new Map<string, Omit<Commit, "ref">>();
/** What it answers for pictures in texts, by their addresses. */
export const pictures = new Map<string, (range: string | undefined) => Response>();
/** What was put there for texts, by whose it is: a repository, or an issue. */
export const uploaded: Array<{ readonly to: string } & Pick<NewPicture, "name" | "type">> = [];
/** How the host takes pictures now. */
const TAKES = { largest: 1000, isPublic: false, isBroken: false };
export const takes = { ...TAKES };
const putPicture = (to: string, { name, type }: NewPicture) =>
  Effect.suspend(() =>
    takes.isBroken
      ? Effect.fail(new ForgeProblem({ reason: { _tag: "Unavailable" }, detail: "The storage is full." }))
      : Effect.succeed(`/pictures/${uploaded.push({ to, name, type })}`),
  );
/** The last commits of branches. */
export const heads = new Map<string, string>();
/** Branches that not everybody may push to, or of which the host does not say so. */
export const guarded = new Map<string, true | undefined>();

const missing = Effect.fail(new ForgeProblem({ reason: { _tag: "Missing" }, detail: "There is no such thing" }));
const signedIn = <A>(token: Redacted.Redacted, effect: Effect.Effect<A, ForgeProblem>, what = "") =>
  Effect.suspend(() => {
    const access = tokens.get(Redacted.value(token));
    asked.push({ what, token: Redacted.value(token) });
    return access === undefined
      ? Effect.fail(new ForgeProblem({ reason: { _tag: "SignIn" }, detail: "The token is not good" }))
      : access === "unknown"
        ? Effect.fail(new ForgeProblem({ reason: { _tag: "Unavailable" }, detail: "The host does not answer" }))
        : access === "none"
          ? missing
          : effect;
  });

/** What was made there, by its name, and which releases it has, the newest first. */
export const repositories = new Map<string, MadeRepository>();
export const releases: Array<Release> = [];
/** A workflow that can be meant by its number too. */
export const RELEASES = { file: "release.yml", number: "77" };
/** What was started, and how each run is now, for tests to change. */
export const started: Array<NewRun> = [];
export const runs = new Map<number, Run>();
export const aRun = (id: number, more: Partial<Run> = {}): Run => ({
  id,
  url: `${FORGE_ADDRESS}/acme/app/runs/${id}`,
  ref: "main",
  commit: "c0ffee1",
  state: "pending",
  workflow: RELEASES.file,
  jobs: [],
  artifacts: [],
  ...more,
});
/** What was told to end. */
export const cancelled: Array<number> = [];
/** What runs have left, by its ID: the answer of the host. */
export const artifacts = new Map<string, () => Response>();
/** How many looks at a run find nothing, though it was started. */
export const whileStarting = { hides: 0 };
const madeAs = (repository: string, isPublic: boolean) =>
  Effect.sync((): MadeRepository => {
    const url = `${FORGE_ADDRESS}/${repository}`;
    const made = { repository, url, clone: `${url}.git`, isPublic };
    repositories.set(repository, made);
    return made;
  });

/** The labels that the host of repositories has. In the tracker any word is one. */
export const labels = ["bug", "needs-e2e", "tides"];
const people = (names: ReadonlyArray<string>) => names.map((login) => ({ ...me, login }));
const changedBy = (before: ReadonlyArray<string>, { add, remove }: AddedAndRemoved = { add: [], remove: [] }) => [
  ...new Set([...before.filter((one) => !remove.includes(one)), ...add]),
];
const loginsOf = (all: ReadonlyArray<Person>) => all.map(({ login }) => login);
const labelled = (before: Unplaced<Pull>["labels"], change?: AddedAndRemoved) =>
  changedBy(
    before.map(({ name }) => name),
    change,
  ).map((name) => ({ name, color: null }));

const pictureThere: NonNullable<ForgeAdapter["picture"]> = ({ token }, { address, range }) =>
  signedIn(
    token,
    Effect.suspend(() => {
      const found = pictures.get(address);
      return found === undefined
        ? missing
        : Effect.succeed(HttpClientResponse.fromWeb(HttpClientRequest.get(address), found(range)));
    }),
    "picture",
  );

/** What the host knows and does. */
export const adapter: ForgeAdapter = {
  forge: {
    kind: ForgeKind.make("fake"),
    name: "Fake",
    logo: "",
    address: FORGE_ADDRESS,
    pull: { name: "pull request", short: "PR", sign: "#" },
    reviews: { verdicts: ["comment", "approve", "requestChanges"], ofOwn: ["comment"] },
    issuesIn: "repository",
    searchedBy: { name: "Search", example: "label:bug" },
    pages: [{ kind: "pull", path: String.raw`^/(?<repository>\w+/\w+)/pull/(?<number>\d+)(?=/|$)` }],
    commits: [String.raw`^/(?<repository>\w+/\w+)/commit/(?<commit>[0-9a-f]+)$`],
    repositories: "^/(?<repository>[^/]+/[^/]+)(?=/|$)",
    pictures: { here: "^/pictures/", video: "^/pictures/.*video" },
    service: ServiceId.make("fake"),
  },
  picture: pictureThere,
  uploads: {
    terms: () => Effect.sync(() => ({ largest: takes.largest, isPublic: takes.isPublic })),
    put: ({ repository }, picture) => Effect.map(putPicture(repository, picture), (path) => `${FORGE_ADDRESS}${path}`),
  },
  // Whoever sees no repository is somebody there all the same.
  me: ({ token }) =>
    Effect.suspend(() => {
      const login = Redacted.value(token);
      return tokens.get(login) === "none"
        ? Effect.succeed({ ...me, login })
        : signedIn(token, Effect.succeed(login === FORGE_TOKEN ? me : { ...me, login }), "me");
    }),
  access: ({ token }) =>
    signedIn(
      token,
      Effect.sync(() => (tokens.get(Redacted.value(token)) === "write" ? "write" : "read")),
      "access",
    ),
  say: ({ number }, { body }) =>
    Effect.suspend(() => {
      const pull = pulls.get(number);
      if (pull === undefined) {
        return missing;
      }
      const said = comment(`said-${pull.entries.length}`, body, me.login);
      pulls.set(number, { ...pull, entries: [...pull.entries, { _tag: "Said", comment: said }] });
      return Effect.succeed(said);
    }),
  labels: () => Effect.succeed(labels.map((name) => ({ name, color: null }))),
  candidates: (_at, text) => Effect.succeed(people(["ann", "bob"].filter((login) => login.includes(text)))),
  issues: {
    list: (_at, { text = "" }) =>
      Effect.sync(() => [...ownIssues.values()].filter(({ title }) => title.includes(text)).map(withoutStatus)),
    read: ({ number }) =>
      Effect.suspend(() => {
        const issue = ownIssues.get(number);
        return issue === undefined ? missing : Effect.succeed(withoutStatus(issue));
      }),
    mine: ({ token }) => signedIn(token, listingOf(myIssues, token), "my issues"),
    update: ({ number }, { was, title, body, state, labels: changed, assignees }) =>
      Effect.suspend(() => {
        const issue = ownIssues.get(number);
        if (issue === undefined) {
          return missing;
        }
        return Effect.map(asSeen(was, issue), () => {
          const now = {
            ...withoutStatus(issue),
            title: title ?? issue.title,
            body: body ?? issue.body,
            state: state ?? issue.state,
            labels: labelled(issue.labels, changed),
            assignees: people(changedBy(loginsOf(issue.assignees), assignees)),
          };
          ownIssues.set(number, now);
          return now;
        });
      }),
    create: ({ repository }, { title, body, labels: given, assignees }) =>
      Effect.sync(() => {
        const number = ownIssues.size + 1;
        const issue = anIssue(number, {
          title,
          body,
          url: `${FORGE_ADDRESS}/${repository}/issues/${number}`,
          labels: given.map((name) => ({ name, color: null })),
          assignees: people(assignees.filter((login) => login !== STRANGER)),
        });
        ownIssues.set(number, issue);
        return issue;
      }),
  },
  code: {
    pulls: ({ token }, { head, text = "", isMine = false, awaitsMe = false }) =>
      signedIn(
        token,
        Effect.sync(() =>
          [...pulls.values()].filter(
            (pull) =>
              (head === undefined || pull.head === head) &&
              pull.title.includes(text) &&
              (!isMine || pull.author?.login === me.login) &&
              (!awaitsMe || pull.reviewers.some(({ login }) => login === me.login)),
          ),
        ),
        "pulls",
      ),
    mine: ({ token }) => signedIn(token, listingOf(mine, token), "mine"),
    numbered: () => Effect.succeed([]),
    pull: ({ token, number }, { isLook } = { isLook: false }) =>
      signedIn(
        token,
        Effect.suspend(() => {
          const pull = pulls.get(number);
          if (pull === undefined) {
            return missing;
          }
          // Real hosts aren't asked for that where nobody reads it.
          return Effect.succeed(isLook ? { ...pull, methods: MergeMethod.literals, areMethodsGuessed: true } : pull);
        }),
        "pull",
      ),
    pushes: () => Effect.succeed([]),
    compare: () => Effect.succeed({ files: [], isCut: false }),
    files: ({ number }) => Effect.sync(() => files.get(number) ?? []),
    commit: ({ token, commit: id }) =>
      signedIn(
        token,
        Effect.suspend(() => {
          const commit = commits.get(id);
          return commit === undefined ? missing : Effect.succeed(commit);
        }),
        "commit",
      ),
    file: () => missing,
    checkLog: () => missing,
    branches: (_at, text) => Effect.succeed(["main", "next"].filter((name) => name.startsWith(text))),
    rerun: ({ number }, check, was) =>
      Effect.suspend(() => {
        const pull = pulls.get(number);
        if (pull !== undefined && was?.commit !== undefined && was.commit !== pull.commit) {
          return Effect.fail(new ForgeProblem({ reason: { _tag: "Changed" }, detail: "There are new commits" }));
        }
        const again = (pull?.checks ?? []).filter((one) => (check === undefined ? hasFailed(one) : one.id === check));
        if (pull === undefined || again.length === 0) {
          return missing;
        }
        const names = again.map(({ name }) => name);
        reruns.push(...names);
        pulls.set(number, {
          ...pull,
          checks: pull.checks.map((one) =>
            again.includes(one) ? Object.assign({}, one, { state: "pending" as const }) : one,
          ),
        });
        return Effect.succeed(names);
      }),
    review: ({ number }, review) =>
      Effect.suspend(() => {
        const pull = pulls.get(number);
        if (pull === undefined) {
          return missing;
        }
        reviews.push(review);
        const said = comment(`review-${reviews.length}`, review.body, me.login);
        pulls.set(number, {
          ...pull,
          entries: [...pull.entries, { _tag: "Reviewed", verdict: SAID_AS[review.verdict], comment: said }],
        });
        return Effect.succeed({ url: `${pull.url}#review`, ids: [said.id] });
      }),
    openPull: ({ token }, { title, body, head, base = "main", isStacked }) =>
      signedIn(
        token,
        Effect.sync(() => {
          const number = pulls.size + 100;
          const below = isStacked ? pullBelow(base) : undefined;
          const stack = below === undefined ? undefined : stackOn(number, [below.number]);
          const opened = aPull(number, { title, body, head, base, ...(stack === undefined ? {} : { stack }) });
          pulls.set(number, opened);
          return { number, url: opened.url, stack };
        }),
        "openPull",
      ),
    discuss: ({ token, number }, { body, code }) =>
      signedIn(
        token,
        Effect.suspend(() => {
          const pull = pulls.get(number);
          if (pull === undefined) {
            return missing;
          }
          const said = comment(`code-${pull.entries.length}`, body, me.login);
          const where =
            code._tag === "File"
              ? { line: null, side: "new" as const, isOnFile: true as const }
              : code._tag === "Place"
                ? { line: null, side: code.place.side, isOnFile: true as const, place: code.place }
                : { line: code.last.number, side: code.last.side };
          const about = { path: code.path, ...where, isResolved: false, isOutdated: false };
          pulls.set(number, {
            ...pull,
            entries: [...pull.entries, { _tag: "Discussion", id: said.id, ...about, comments: [said] }],
          });
          return Effect.succeed(said);
        }),
        "discuss",
      ),
    resolve: ({ token, number }, { discussion, isResolved }) =>
      signedIn(
        token,
        Effect.suspend(() => {
          const pull = pulls.get(number);
          if (pull === undefined) {
            return missing;
          }
          const at = pull.entries.findIndex((entry) => entry._tag === "Discussion" && entry.id === discussion);
          const entry = pull.entries[at];
          if (entry?._tag !== "Discussion") {
            return missing;
          }
          pulls.set(number, { ...pull, entries: pull.entries.with(at, { ...entry, isResolved }) });
          return Effect.void;
        }),
        "resolve",
      ),
    update: ({ token, number }, change) =>
      signedIn(
        token,
        Effect.suspend(() => {
          const pull = pulls.get(number);
          if (pull === undefined) {
            return missing;
          }
          if (change.reviewers?.add.includes(STRANGER) === true) {
            return Effect.fail(new ForgeProblem({ reason: { _tag: "Refused" }, detail: "Somebody is nobody here" }));
          }
          const { title = pull.title, body = pull.body, base = pull.base, state = pull.state, isDraft } = change;
          const seen = asSeen(change.was, pull);
          const { stack, ...rest } = pull;
          const now = {
            ...rest,
            ...(stack === undefined || change.isStacked === false ? {} : { stack }),
            title,
            body,
            base,
            state: isDraft === undefined ? state : isDraft ? ("draft" as const) : ("open" as const),
            labels: labelled(pull.labels, change.labels),
            reviewers: people(changedBy(loginsOf(pull.reviewers), change.reviewers)),
            assignees: people(changedBy(loginsOf(pull.assignees), change.assignees)),
          };
          return Effect.map(seen, () => {
            pulls.set(number, now);
            return now;
          });
        }),
        "update",
      ),
    merge: ({ token, number }, { method }) =>
      signedIn(
        token,
        Effect.suspend(() => {
          const pull = pulls.get(number);
          if (pull === undefined) {
            return missing;
          }
          merged.push({ number, method });
          for (const one of [number, ...mergedWith(number, pull.stack)]) {
            pulls.set(one, { ...(pulls.get(one) ?? aPull(one)), state: "merged" });
          }
          return Effect.as(whileMerging.happens, "merged" as const);
        }),
        "merge",
      ),
    mergeLater: ({ number }, how) =>
      Effect.sync(() => {
        const { mergesBy: _was, ...pull } = pulls.get(number) ?? aPull(number);
        pulls.set(number, how === null ? pull : { ...pull, mergesBy: how.method });
      }),
    terms: () => Effect.succeed({ _tag: "CanWait" }),
    updateBranch: ({ number }, { commit }) =>
      Effect.suspend(() => {
        const pull = pulls.get(number) ?? aPull(number);
        return Effect.map(asSeen({ commit }, pull), () => {
          pulls.set(number, { ...pull, commit: `${commit}+main` });
        });
      }),
    headBranch: (_at, name) => Effect.sync(() => ({ commit: heads.get(name) ?? null })),
    deleteBranch: (_at, { name }) => Effect.sync(() => void heads.delete(name)),
    restoreBranch: (_at, { name, commit }) => Effect.sync(() => void heads.set(name, commit)),
    revert: ({ number }) =>
      Effect.sync(() => {
        const made = aPull(number + 1000, { title: `Revert "Change ${number}"` });
        pulls.set(made.number, made);
        return made;
      }),
  },
  comments: {
    edit: () => Effect.void,
    remove: () => Effect.void,
  },
  searches: {
    all: ({ token }, query) =>
      signedIn(
        token,
        Effect.suspend(() => {
          const found = inSearch.get(query);
          return found === undefined
            ? Effect.fail(new ForgeProblem({ reason: { _tag: "Refused" }, detail: `"${query}" is no search` }))
            : Effect.succeed(found);
        }),
        "search",
      ),
    find: ({ token }, wanted) =>
      signedIn(
        token,
        Effect.sync(() => {
          lookedFor.push(wanted);
          return { ...NOTHING_FOUND, ...onHost.get(wanted.text) };
        }),
        "find",
      ),
  },
  repos: {
    releasesAs: ["draft"],
    own: ({ token }) =>
      signedIn(
        token,
        Effect.sync(() =>
          Array.from(repositories.values(), (one, index) => ({ ...one, changedAt: index })).toReversed(),
        ),
        "own",
      ),
    create: ({ token }, { owner = me.login, name, isPublic }) =>
      signedIn(token, madeAs(`${owner}/${name}`, isPublic), "create"),
    fork: ({ token, repository }, { owner = me.login, name = repository.replace(/^.*\//, "") }) =>
      signedIn(token, madeAs(`${owner}/${name}`, false), "fork"),
    branch: ({ token }, name) =>
      signedIn(
        token,
        Effect.sync(() => ({ isMain: name === "main", isProtected: guarded.has(name) ? guarded.get(name) : false })),
        "branch",
      ),
    releases: ({ token }) =>
      signedIn(
        token,
        Effect.sync(() => [...releases]),
        "releases",
      ),
    release: ({ token }, tag) =>
      signedIn(
        token,
        Effect.suspend(() => {
          const found = releases.find((one) => tag === undefined || one.tag === tag);
          return found === undefined ? missing : Effect.succeed(found);
        }),
        "release",
      ),
    createRelease: ({ token, repository }, { tag, title = tag, notes, isDraft, isPrerelease }) =>
      signedIn(
        token,
        Effect.sync(() => {
          const url = `${FORGE_ADDRESS}/${repository}/releases/${tag}`;
          const made = { tag, title, url, notes, isDraft, isPrerelease, at: isDraft ? null : 0, files: [] };
          releases.unshift(made);
          return made;
        }),
        "createRelease",
      ),
    runOf: ({ token, repository }, workflow) =>
      signedIn(
        token,
        Effect.succeed({
          repository: repository.toLowerCase(),
          workflow: workflow === RELEASES.number ? RELEASES.file : workflow,
        }),
        "runOf",
      ),
    start: ({ token }, wanted) =>
      signedIn(
        token,
        Effect.sync(() => {
          const run = aRun(started.push(wanted), wanted.ref === undefined ? {} : { ref: wanted.ref });
          runs.set(run.id, run);
          return run;
        }),
        "start",
      ),
    run: ({ token }, id) =>
      signedIn(
        token,
        Effect.suspend(() => {
          const run = whileStarting.hides > 0 ? undefined : runs.get(id);
          whileStarting.hides = Math.max(0, whileStarting.hides - 1);
          return run === undefined ? missing : Effect.succeed(run);
        }),
        "run",
      ),
    ofRun: ({ token, repository }, id) =>
      signedIn(
        token,
        Effect.suspend(() => {
          const run = runs.get(id);
          return run === undefined
            ? missing
            : Effect.succeed({ repository: repository.toLowerCase(), workflow: run.workflow });
        }),
        "ofRun",
      ),
    runs: ({ token }, { commit, branch }) =>
      signedIn(
        token,
        Effect.sync(() =>
          [...runs.values()].filter(
            (run) => (commit === undefined || run.commit === commit) && (branch === undefined || run.ref === branch),
          ),
        ),
        "runs",
      ),
    cancel: ({ token }, id) =>
      signedIn(
        token,
        Effect.sync(() => void cancelled.push(id)),
        "cancel",
      ),
    artifact: ({ token }, id) =>
      signedIn(
        token,
        Effect.suspend(() => {
          const answer = artifacts.get(id);
          return answer === undefined
            ? missing
            : Effect.succeed(HttpClientResponse.fromWeb(HttpClientRequest.get(FORGE_ADDRESS), answer()));
        }),
        "artifact",
      ),
  },
};

export const TRACKER_ADDRESS = "https://tracker.example";
/** Within what the IDs of its people are of one alone, on whichever site they are. */
export const TRACKER_PEOPLE = "https://people.example";
export const PROJECT = "ABC";
const TODO: Status = { name: "To Do", stage: "todo" };
const DOING: Status = { name: "In Progress", stage: "doing" };
const DONE: Status = { name: "Done", stage: "done" };
export const anIssue = (number: number, more: Partial<UnplacedIssue> = {}): UnplacedIssue => ({
  number,
  url: `${TRACKER_ADDRESS}/browse/${PROJECT}-${number}`,
  title: `Task ${number}`,
  author: me,
  labels: [],
  createdAt: 0,
  updatedAt: 0,
  state: "open",
  status: TODO,
  type: "Task",
  priority: "High",
  assignees: [],
  body: "",
  entries: [],
  moves: [
    { id: "1", name: "Start", to: DOING },
    { id: "2", name: "Finish", to: DONE },
  ],
  ...more,
});
/** What there is in the only project of the tracker, for tests to change. */
export const issues = new Map<number, UnplacedIssue>();
/** The same in the repository of the other host, which has no workflow. */
export const ownIssues = new Map<number, UnplacedIssue>();
function withoutStatus({ status: _status, type: _type, priority: _priority, moves: _moves, ...issue }: UnplacedIssue) {
  return issue;
}
/** What is in the searches of the host now, by their words. Any other is refused. */
export const inSearch = new Map<string, ReadonlyArray<Found>>();
const NOTHING_FOUND: UnplacedFound = { total: 0, isPartial: false, unused: [], items: [] };
/** What people find on the host now, by their words. */
export const onHost = new Map<string, Partial<UnplacedFound>>();
/** What they looked for there. */
export const lookedFor: Array<HostSearch> = [];
/** What was looked for in the whole tracker. */
export const searches: Array<Parameters<Tracking["search"]>[1]> = [];

const issueAt = ({ repository, number }: { readonly repository: string; readonly number: number }) =>
  Effect.suspend(() => {
    const issue = repository === PROJECT ? issues.get(number) : undefined;
    return issue === undefined ? missing : Effect.succeed(issue);
  });
/** Somebody whom the tracker knows for good. Nobody may keep how they are called there. */
export const known = (login: string): Person => ({ ...me, login, known: { id: `id-${login}`, isBot: false } });
const change = (number: number, more: Partial<UnplacedIssue>) => {
  issues.set(number, { ...(issues.get(number) ?? anIssue(number)), ...more });
};

/** What an issue tracker knows and does, that has neither repositories nor pull requests. */
export const trackerHost: ForgeAdapter = {
  forge: {
    kind: ForgeKind.make("tracker"),
    name: "Tracker",
    logo: "",
    address: TRACKER_ADDRESS,
    issuesIn: "project",
    pages: [{ kind: "issue", path: String.raw`^/browse/(?<repository>[A-Z]+)-(?<number>\d+)$` }],
    pictures: { here: "^/pictures/" },
    service: ServiceId.make("tracker"),
  },
  me: () => Effect.succeed(me),
  access: ({ token, repository }) =>
    signedIn(token, repository === PROJECT ? Effect.succeed("write" as const) : missing, `access ${repository}`),
  say: (at, { body }) =>
    Effect.map(issueAt(at), ({ entries }) => {
      const said = comment(`said-${entries.length}`, body, me.login);
      change(at.number, { entries: [...entries, { _tag: "Said", comment: said }] });
      return said;
    }),
  comments: { edit: () => Effect.void, remove: () => Effect.void },
  picture: pictureThere,
  uploads: {
    areOfItem: true,
    terms: () => Effect.sync(() => ({ largest: takes.largest, isPublic: false })),
    put: (at, picture) =>
      Effect.flatMap(issueAt({ repository: at.repository, number: at.number ?? 0 }), ({ number }) =>
        Effect.map(putPicture(`${at.repository}-${number}`, picture), (path) => `${TRACKER_ADDRESS}${path}`),
      ),
  },
  people: {
    areNamesKept: false,
    placeOf: () => Effect.succeed(TRACKER_PEOPLE),
    lookUp: () => missing,
    search: () => Effect.succeed([]),
    write: (_named, label) => label,
  },
  issues: {
    list: () => Effect.sync(() => [...issues.values()]),
    mine: ({ token }) => signedIn(token, listingOf(myIssues, token), "my issues"),
    read: (at) => signedIn(at.token, issueAt(at), "issue"),
    update: (at, { title, body, labels: changed }) =>
      Effect.map(issueAt(at), (issue) => {
        const now = {
          ...issue,
          title: title ?? issue.title,
          body: body ?? issue.body,
          labels: labelled(issue.labels, changed),
        };
        issues.set(at.number, now);
        return now;
      }),
    create: ({ repository }, { title, body, labels: given, assignees }) =>
      Effect.sync(() => {
        const number = issues.size + 100;
        const issue = anIssue(number, {
          title,
          body,
          url: `${TRACKER_ADDRESS}/browse/${repository}-${number}`,
          labels: given.map((name) => ({ name, color: null })),
          assignees: assignees.map((login) => known(login)),
        });
        issues.set(number, issue);
        return issue;
      }),
  },
  tracker: {
    projects: () => Effect.succeed([{ key: PROJECT, name: "The project" }]),
    search: (_host, wanted) =>
      Effect.sync(() => {
        searches.push(wanted);
        return Array.from(issues.values(), (issue) => ({ ...issue, repository: PROJECT }));
      }),
    move: (at, to) =>
      Effect.flatMap(issueAt(at), ({ moves = [] }) => {
        const way = moves.find(({ name, to: { name: status } }) => name === to || status === to);
        if (way === undefined) {
          return Effect.fail(new ForgeProblem({ reason: { _tag: "Refused" }, detail: "There is no such way" }));
        }
        change(at.number, { status: way.to, state: way.to.stage === "done" ? "closed" : "open" });
        return Effect.succeed(way.to);
      }),
    people: () => Effect.succeed([]),
    assign: (at, to) =>
      Effect.map(issueAt(at), () => {
        const person = to === null ? null : known(to === "me" ? me.login : to);
        change(at.number, { assignees: person === null ? [] : [person] });
        return person;
      }),
  },
};

/** An issue tracker that is only in memory. */
export const fakeTrackerPlugin = ServerPlugin.make({
  id: "tracker",
  name: "Tracker",
  description: "A tracker for tests.",
  uses: [Adapters],
  layer: Adapters.add(trackerHost),
});

/** A host that is only in memory. */
export const fakeForgePlugin = ServerPlugin.make({
  id: "fake",
  name: "Fake",
  description: "A host for tests.",
  uses: [Adapters],
  layer: Adapters.add(adapter),
});

export const CODE_ADDRESS = "https://code.example";
const { issues: _issues, ...withoutIssues } = adapter;
const { uploads: _uploads, ...withoutUploads } = withoutIssues;
const { issuesIn: _issuesIn, ...forgeOfCode } = adapter.forge;

/** A host with the same pull requests that has no issues, and takes no pictures. */
export const codeHost: ForgeAdapter = {
  ...withoutUploads,
  forge: { ...forgeOfCode, kind: ForgeKind.make("code"), name: "Code", address: CODE_ADDRESS },
};

export const MARKING_ADDRESS = "https://marking.example";
/** Those of which it does not say how they are, for tests to change. */
export const unmarked = new Set<number>();
/** Those of whose changes it tells. */
export const heard = new Set<number>();
/** The pull requests that it was asked for at once, each time. */
export const askedAtOnce: Array<ReadonlyArray<number>> = [];

/** One with the same pull requests, that tells of many at once how they are. */
export const markingHost: ForgeAdapter = {
  ...codeHost,
  forge: { ...forgeOfCode, kind: ForgeKind.make("marking"), name: "Marking", address: MARKING_ADDRESS },
  ...(adapter.code === undefined
    ? {}
    : {
        code: {
          ...adapter.code,
          listen: () => Effect.never,
          hears: ({ number }) => Effect.sync(() => heard.has(number)),
          marks: ({ token }, items) =>
            signedIn(
              token,
              Effect.sync(() => {
                askedAtOnce.push(items.map(({ number }) => number));
                return items.map(({ number }) => {
                  const pull = pulls.get(number);
                  return pull === undefined || unmarked.has(number) ? null : JsonText.of(pull);
                });
              }),
              "marks",
            ),
        },
      }),
};

export const MIXED_ADDRESS = "https://mixed.example";

/** One with the same pull requests in repositories, and the issues of the tracker in projects. */
export const mixedHost: ForgeAdapter = {
  ...trackerHost,
  ...withoutIssues,
  forge: {
    ...adapter.forge,
    kind: ForgeKind.make("mixed"),
    name: "Mixed",
    address: MIXED_ADDRESS,
    issuesIn: "project",
    pages: [...adapter.forge.pages, ...trackerHost.forge.pages],
  },
};

/** The hosts as they are at first. A file that has them calls this after each test. */
export const resetForge = (): void => {
  for (const all of [
    pulls,
    commits,
    issues,
    ownIssues,
    tokens,
    mine,
    myIssues,
    partial,
    files,
    inSearch,
    onHost,
    repositories,
    runs,
    artifacts,
    unmarked,
    heard,
    pictures,
    guarded,
    heads,
  ]) {
    all.clear();
  }
  tokens.set(FORGE_TOKEN, "write");
  whileMerging.happens = Effect.void;
  whileStarting.hides = 0;
  Object.assign(takes, TAKES);
  for (const all of [
    uploaded,
    asked,
    merged,
    searches,
    lookedFor,
    reviews,
    reruns,
    releases,
    started,
    cancelled,
    askedAtOnce,
  ]) {
    all.length = 0;
  }
};

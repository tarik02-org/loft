import { credentials } from "@distilled.cloud/github/Credentials";
import { GraphQLLive } from "@distilled.cloud/github/GraphQL";
import * as Retry from "@distilled.cloud/github/Retry";
import * as Actions from "@distilled.cloud/github/actions";
import * as Git from "@distilled.cloud/github/git";
import * as Issues from "@distilled.cloud/github/issues";
import * as Pulls from "@distilled.cloud/github/pulls";
import * as Repos from "@distilled.cloud/github/repos";
import * as Search from "@distilled.cloud/github/search";
import * as Users from "@distilled.cloud/github/users";
import { ServiceId } from "@loft/domain/Connection";
import type { ForgeAdapter, Host, PullRequests } from "@loft/plugin-coding/contract/Adapters";
import { ForgeKind, personNamed, splitMessage } from "@loft/plugin-coding/contract/Forge";
import type { AsSeen, Forge } from "@loft/plugin-coding/contract/Forge";
import {
  LABELS,
  LISTED,
  MOST,
  asking as askingHost,
  ifThere,
  logOf,
  pictureFrom,
  storedFrom,
  saidOf,
  upTo,
  wholeFrom,
} from "@loft/plugin-coding/contract/adapting";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import { updateIssue, updatePull } from "./change.ts";
import { deleteBranch, headBranch, restoreBranch, revert, updateBranch } from "./branches.ts";
import { editComment, readReactions, removeComment, setReaction } from "./comments.ts";
import { compare } from "./compare.ts";
import { conditional } from "./conditional.ts";
import { makeEvents } from "./events.ts";
import { findAll, findWanted, findIssues, findNumber, findPulls, searching, unlessSpent } from "./found.ts";
import { meaningIn } from "./jobLog.ts";
import { commentOf, fileOf, isOwnServer, isUser, issueOf, itemOf, namedOf, personOf, placeOf, time } from "./meant.ts";
import { makeMerge, mergeLater, tellingMerges } from "./merge.ts";
import { readMine, readMyIssues } from "./mine.ts";
import { readPull } from "./pull.ts";
import { readPushes } from "./pushes.ts";
import { makeQuota } from "./quota.ts";
import { placesOfPicture } from "./pictures.ts";
import { repos } from "./repos.ts";
import { rerun } from "./rerun.ts";
import { linesAt, review } from "./review.ts";
import { markSeen, readSeen } from "./seen.ts";
import { stackOnto } from "./stacks.ts";
import { makeThreads } from "./threads.ts";
import { makeUploads } from "./uploads.ts";

export const FORGE: Forge = {
  kind: ForgeKind.make("github"),
  name: "GitHub",
  logo: "M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12",
  address: "https://github.com",
  pull: { name: "pull request", short: "PR", sign: "#" },
  reviews: { verdicts: ["comment", "approve", "requestChanges"], ofOwn: ["comment"], onlyInPatches: true },
  updatesBy: ["merge", "rebase"],
  issuesIn: "repository",
  searchedBy: { name: "Search", example: "is:issue is:open label:bug repo:acme/app" },
  pages: [
    {
      kind: "pull",
      path: String.raw`^/(?<repository>[^/]+/[^/]+)/pull/(?<number>\d+)(?=/|$)(?<changes>/(?:files|changes)(?=/|$))?`,
    },
    { kind: "issue", path: String.raw`^/(?<repository>[^/]+/[^/]+)/issues/(?<number>\d+)(?=/|$)` },
  ],
  commits: [
    String.raw`^/(?<repository>[^/]+/[^/]+)/(?:commit|pull/(?<pull>\d+)/commits)/(?<commit>[0-9a-f]{7,64})(?=/|$)`,
  ],
  files: "blob",
  repositories: "^/(?<repository>[^/]+/[^/]+)(?=/|$)",
  pictures: {
    here: String.raw`^/(?:user-attachments/(?:assets|files)/|[^/]+/[^/]+/raw/|[^/]+/[^/]+/blob/[^?]+\?(?:.*&)?raw=(?:1|true)(?:&|$))`,
    elsewhere: String.raw`^https://(?:private-user-images|raw)\.githubusercontent\.com/`,
    video: "^/user-attachments/assets/",
  },
  service: ServiceId.make("github"),
};

/** As many files of a commit are in one answer. */
const FILES_OF_COMMIT = 300;

/** As many people are offered to choose from. */
const PEOPLE = 10;
/** As many branches are. */
const BRANCHES = 30;

export const apiOf = (address: string): string =>
  isOwnServer(address) ? `${address}/api/v3` : `https://api.${new URL(address).host}`;

export const makeAdapter = Effect.fn("makeGitHubAdapter")(function* () {
  const plain = yield* HttpClient.HttpClient;
  const quota = makeQuota();
  const threads = makeThreads(quota);
  const http = plain.pipe(conditional(), HttpClient.tap(quota.note), tellingMerges);
  /** It reads no more of an answer than is wanted, which `conditional` would. */
  const reading = HttpClient.tap(plain, quota.note);

  /** Runs what asks GitHub, as whom the host says. */
  const asking = ({ address, token }: Host) =>
    askingHost({
      name: "GitHub",
      http,
      own: Layer.merge(credentials({ token, apiBaseUrl: apiOf(address) }), GraphQLLive),
      retry: Retry.Retry,
    });

  // Its blob is the very file that the changes are of, whatever was pushed since.
  const readFile: PullRequests["file"] = ({ blob, ...at }) => {
    const { owner, repo } = placeOf(at);
    const there = UrlPath.make`${UrlPath.raw(apiOf(at.address))}/repos/${owner}/${repo}`;
    const place =
      blob === undefined
        ? UrlPath.make`${UrlPath.raw(there)}/contents/${UrlPath.segments(at.path)}?ref=${at.commit}`
        : UrlPath.make`${UrlPath.raw(there)}/git/blobs/${blob}`;
    return wholeFrom({
      http: reading,
      name: "GitHub",
      token: at.token,
      at: HttpClientRequest.setHeader(HttpClientRequest.get(place), "accept", "application/vnd.github.raw+json"),
    });
  };

  const search = Effect.fn("GitHub.searchPeople")(function* (host: Host, words: string) {
    yield* searching(quota, host);
    const { items } = yield* asking(host)(Search.users({ q: `${words} type:user`, per_page: PEOPLE }));
    return items.map(namedOf);
  });

  return {
    forge: FORGE,
    people: {
      areNamesKept: true,
      lookUp: (host, id) => Effect.map(asking(host)(Users.getById({ account_id: Number(id) })), namedOf),
      search,
      // GitHub shows no more than this of the login of an app, and listens to it.
      write: ({ handle }, label) => (handle ? `@${handle.replace(/\[bot\]$/, "")}` : label),
    },
    me: (host) => Effect.map(asking(host)(Users.getAuthenticated({})), personOf),
    access: (at) =>
      Repos.get(placeOf(at)).pipe(
        Effect.map(({ permissions, archived }) => (permissions?.push === true && !archived ? "write" : "read")),
        asking(at),
      ),
    picture: (at, { address, range }) =>
      pictureFrom({
        http: plain,
        name: "GitHub",
        token: at.token,
        range,
        places: placesOfPicture(at, apiOf(at.address), address),
      }),
    uploads: makeUploads({ http: plain, read: asking }),
    say: (at, { body, discussion }) =>
      discussion === undefined
        ? Issues.createComment({ ...placeOf(at), issue_number: at.number, body }).pipe(
            Effect.map((comment) => commentOf("comment", comment)),
            asking(at),
          )
        : Pulls.createReplyForReviewComment({
            ...placeOf(at),
            pull_number: at.number,
            comment_id: Number(discussion),
            body,
          }).pipe(
            Effect.map((comment) => commentOf("code", comment)),
            asking(at),
          ),
    labels: (at) =>
      upTo(Issues.listLabelsForRepo.items({ ...placeOf(at), per_page: 100 }), LABELS).pipe(
        Effect.map((labels) => labels.map(({ name, color }) => ({ name, color: `#${color}` }))),
        asking(at),
      ),
    // It can't be searched, and says no names. Asked again, it mostly answers that it is the same, which does not count.
    candidates: (at, text) =>
      upTo(Issues.listAssignees.items({ ...placeOf(at), per_page: 100 })).pipe(
        Effect.map((all) =>
          all
            .filter(({ login }) => login.toLowerCase().includes(text.toLowerCase()))
            .slice(0, LISTED)
            .map(personOf),
        ),
        asking(at),
      ),
    issues: {
      update: (at, change) => asking(at)(updateIssue(at, change)),
      list: (at, wanted) =>
        wanted.text !== undefined || wanted.isMine === true
          ? asking(at)(findIssues(quota, at, wanted))
          : Issues.listForRepo
              .items({ ...placeOf(at), state: wanted.state, sort: "updated", direction: "desc", per_page: 100 })
              .pipe(
                Stream.take(MOST),
                // Pull requests are issues too for GitHub.
                Stream.filter((issue) => issue.pull_request === undefined),
                Stream.map(issueOf),
                Stream.take(LISTED),
                Stream.runCollect,
                asking(at),
              ),
      mine: (host) =>
        searching(quota, host).pipe(
          Effect.andThen(quota.isSpent("graphql", host.token)),
          Effect.flatMap((spent) => asking(host)(readMyIssues(!spent))),
        ),
      // It leaves out labels and people of who may not push, and says so with what it made.
      create: (at, { title, body, labels, assignees }) =>
        Issues.create({ ...placeOf(at), title, body, labels: [...labels], assignees: [...assignees] }).pipe(
          Effect.map(issueOf),
          asking(at),
        ),
      read: (at) => {
        const of = { ...placeOf(at), issue_number: at.number };
        return Effect.all([Issues.get(of), upTo(Issues.listComments.items({ ...of, per_page: 100 }))], {
          concurrency: 2,
        }).pipe(
          Effect.map(([issue, comments]) => ({
            ...issueOf(issue),
            body: issue.body ?? "",
            entries: saidOf(comments.map((comment) => commentOf("comment", comment))),
          })),
          asking(at),
        );
      },
    },
    code: {
      ...makeEvents(plain),
      pulls: (at, { state, head, ...more }) => {
        if (more.text !== undefined || more.isMine === true || more.awaitsMe === true) {
          return asking(at)(findPulls(quota, at, { state, ...more }));
        }
        const place = placeOf(at);
        return Pulls.list({
          ...place,
          state,
          sort: "updated",
          direction: "desc",
          per_page: LISTED,
          ...(head === undefined ? {} : { head: `${place.owner}:${head}` }),
        }).pipe(
          Effect.map((found) => found.map(itemOf)),
          asking(at),
        );
      },
      numbered: (at) => ifThere(asking(at)(findNumber(at))),
      pull: (at, { isLook } = { isLook: false }) => asking(at)(readPull(at, isLook, threads.read)),
      mine: (host) =>
        searching(quota, host).pipe(
          Effect.andThen(unlessSpent(quota, host, "graphql")),
          Effect.andThen(asking(host)(readMine)),
        ),
      files: (at) =>
        upTo(Pulls.listFiles.items({ ...placeOf(at), pull_number: at.number, per_page: 100 })).pipe(
          Effect.map((files) => files.map(fileOf)),
          asking(at),
        ),
      pushes: (at) => asking(at)(readPushes(at, apiOf(at.address), quota)),
      compare: (at, range) => asking(at)(compare(at, range, readFile)),
      commit: (at) =>
        Repos.getCommit({ ...placeOf(at), ref: at.commit }).pipe(
          Effect.map(
            ({ sha, html_url: url, author, stats, files = [], commit: { message, author: written, committer } }) => ({
              id: sha,
              url,
              ...splitMessage(message),
              author: isUser(author) ? personOf(author) : personNamed(written?.name),
              at: time(committer?.date ?? written?.date ?? ""),
              added: stats?.additions ?? null,
              removed: stats?.deletions ?? null,
              files: files.map(fileOf),
              isCut: files.length >= FILES_OF_COMMIT,
            }),
          ),
          asking(at),
        ),
      file: readFile,
      checkLog: (at, check, wanted) => {
        const { owner, repo } = placeOf(at);
        return logOf({
          // The client only says that it is there. It is at another host, which must not get the token: `fetch` sees to it.
          http: plain,
          name: "GitHub",
          token: at.token,
          check,
          wanted,
          meaning: (job) =>
            Effect.map(asking(at)(Actions.getJobForWorkflowRun({ owner, repo, job_id: Number(job) })), meaningIn),
          at: (job) => UrlPath.make`${UrlPath.raw(apiOf(at.address))}/repos/${owner}/${repo}/actions/jobs/${job}/logs`,
        });
      },
      openPull: Effect.fn("GitHub.openPull")(function* (at, { title, body, head, base, isDraft, isStacked }) {
        const place = placeOf(at);
        const opening = Effect.gen(function* () {
          const into = base ?? (yield* Repos.get(place)).default_branch;
          return yield* Pulls.create({ ...place, title, body, head, base: into, draft: isDraft });
        });
        const opened = yield* asking(at)(opening);
        const { number, html_url: url } = opened;
        // One into the main branch stands on no other.
        const stacked =
          isStacked && base !== undefined
            ? yield* Effect.result(asking(at)(stackOnto(at, number, base)))
            : Result.succeed(undefined);
        return Result.isFailure(stacked)
          ? { number, url, refused: [`It was not stacked: ${stacked.failure.detail}`] }
          : { number, url, stack: stacked.success };
      }),
      rerun: (at, check, was?: AsSeen) => asking(at)(rerun(at, check, was)),
      branches: (at, text) =>
        asking(at)(
          text === ""
            ? Effect.map(Repos.listBranches({ ...placeOf(at), per_page: BRANCHES }), (all) =>
                all.map(({ name }) => name),
              )
            : // It finds only those that begin so, and has no pages.
              Effect.map(Git.listMatchingRefs({ ...placeOf(at), ref: `heads/${text}` }), (refs) =>
                refs.slice(0, BRANCHES).map(({ ref }) => ref.replace(/^refs\/heads\//, "")),
              ),
        ),
      review: (at, said) => asking(at)(review(at, said)),
      discuss: (at, { body, code }) =>
        Pulls.createReviewComment({
          ...placeOf(at),
          pull_number: at.number,
          body,
          commit_id: code.commit,
          ...linesAt(code),
        }).pipe(
          Effect.map((comment) => commentOf("code", comment)),
          asking(at),
        ),
      resolve: (at, { discussion, isResolved }) => asking(at)(threads.resolve(at, Number(discussion), isResolved)),
      update: (at, change) => asking(at)(updatePull(at, change)),
      merge: makeMerge(asking),
      mergeLater: (at, how) => asking(at)(mergeLater(at, how)),
      terms: (at) =>
        Repos.get(placeOf(at)).pipe(
          Effect.map((read) => ({
            methods: [
              ...(read.allow_squash_merge === false ? [] : ["squash" as const]),
              ...(read.allow_merge_commit === false ? [] : ["merge" as const]),
              ...(read.allow_rebase_merge === false ? [] : ["rebase" as const]),
            ],
            canWait: read.allow_auto_merge === true,
          })),
          asking(at),
        ),
      updateBranch: (at, how) => asking(at)(updateBranch(at, how)),
      headBranch: (at, name) => asking(at)(headBranch(at, name)),
      deleteBranch: (at, branch) => asking(at)(deleteBranch(at, branch)),
      restoreBranch: (at, branch) => asking(at)(restoreBranch(at, branch)),
      revert: (at) => asking(at)(revert(at)),
    },
    comments: {
      edit: (at, text) => asking(at)(editComment(at, text)),
      remove: (at) => asking(at)(removeComment(at)),
    },
    reactions: {
      of: (at) => asking(at)(readReactions(at)),
      set: (at, reaction) => asking(at)(setReaction(at, reaction)),
    },
    seen: {
      of: (at) => Effect.andThen(unlessSpent(quota, at, "graphql"), asking(at)(readSeen(at))),
      mark: (at, file) => asking(at)(markSeen(at, file)),
    },
    forkRuns: {
      waiting: (at, commit) =>
        Actions.listWorkflowRunsForRepo({
          ...placeOf(at),
          head_sha: commit,
          status: "action_required",
          per_page: 100,
        }).pipe(
          Effect.map(({ workflow_runs: runs }) =>
            runs.map(({ id, name, html_url: url }) => ({ id, name: name ?? "Workflow", url })),
          ),
          asking(at),
        ),
      approve: (at, id) => Effect.asVoid(asking(at)(Actions.approveWorkflowRun({ ...placeOf(at), run_id: id }))),
    },
    searches: {
      all: (host, query) => asking(host)(findAll(quota, host, query)),
      find: (host, wanted) => asking(host)(findWanted(quota, host, wanted)),
    },
    repos: {
      releasesAs: ["draft", "prerelease"],
      own: (host) => asking(host)(repos.own),
      create: (host, wanted) => asking(host)(repos.create(wanted)),
      fork: (at, to) => asking(at)(repos.fork(at, to)),
      branch: (at, name) => asking(at)(repos.branch(at, name)),
      releases: (at) => asking(at)(repos.releases(at)),
      release: (at, tag) => asking(at)(repos.release(at, tag)),
      createRelease: (at, release) => asking(at)(repos.createRelease(at, release)),
      runOf: (at, workflow) => asking(at)(repos.runOf(at, workflow)),
      start: (at, run) => asking(at)(repos.start(at, run)),
      run: (at, id) => asking(at)(repos.run(at, id)),
      ofRun: (at, id) => asking(at)(repos.ofRun(at, id)),
      runs: (at, of) => asking(at)(repos.runs(at, of)),
      cancel: (at, id) => asking(at)(repos.cancel(at, id)),
      artifact: (at, id) => {
        const { owner, repo } = placeOf(at);
        const place = UrlPath.make`${UrlPath.raw(apiOf(at.address))}/repos/${owner}/${repo}/actions/artifacts/${id}/zip`;
        return storedFrom({
          http: plain,
          name: "GitHub",
          token: at.token,
          range: undefined,
          places: [HttpClientRequest.get(place)],
          what: "artifact",
        });
      },
    },
  } satisfies ForgeAdapter;
});

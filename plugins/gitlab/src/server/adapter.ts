import { credentials } from "@distilled.cloud/gitlab";
import * as Retry from "@distilled.cloud/gitlab/Retry";
import * as Branches from "@distilled.cloud/gitlab/branches";
import * as Discussions from "@distilled.cloud/gitlab/discussions";
import * as Labels from "@distilled.cloud/gitlab/labels";
import * as MergeRequests from "@distilled.cloud/gitlab/merge_requests";
import * as Notes from "@distilled.cloud/gitlab/notes";
import * as Projects from "@distilled.cloud/gitlab/projects";
import * as Users from "@distilled.cloud/gitlab/users";
import { ServiceId } from "@loft/domain/Connection";
import type { ForgeAdapter, Host, ItemAt } from "@loft/plugin-coding/contract/Adapters";
import { ForgeKind, ForgeProblem } from "@loft/plugin-coding/contract/Forge";
import type { AsSeen, Forge } from "@loft/plugin-coding/contract/Forge";
import {
  LABELS,
  asSeen,
  asking as askingHost,
  ifThere,
  logOf,
  pictureFrom,
  storedFrom,
  upTo,
  wholeFrom,
} from "@loft/plugin-coding/contract/adapting";
import { counting } from "@loft/plugin-coding/contract/counting";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import { deleteBranch, headBranch, rebase, restoreBranch, revert } from "./branches.ts";
import { dontMerge } from "./dontMerge.ts";
import { makeEvents } from "./events.ts";
import { find } from "./finding.ts";
import { findAll } from "./found.ts";
import { createIssue, listIssues, readIssue, readMyIssues, updateIssue } from "./issues.ts";
import { makeMeaning } from "./jobLog.ts";
import { commentOf, foundOf, issueOf, listedFound, namedOf, numberedOf, personOf, pullOf } from "./mapping.ts";
import type { Note } from "./mapping.ts";
import { makeMarks } from "./marks.ts";
import { placesOfPicture } from "./pictures.ts";
import { makeJobsOnce } from "./pipelines.ts";
import {
  compare,
  discussOnPull,
  listPulls,
  openPull,
  readCommit,
  readFiles,
  readMine,
  readPull,
  readPushes,
  rerun,
  updatePull,
} from "./pulls.ts";
import { repos } from "./repos.ts";
import { review } from "./review.ts";
import { putPicture, terms } from "./uploads.ts";

export const FORGE: Forge = {
  kind: ForgeKind.make("gitlab"),
  name: "GitLab",
  logo: "m23.6004 9.5927-.0337-.0862L20.3.9814a.851.851 0 0 0-.3362-.405.8748.8748 0 0 0-.9997.0539.8748.8748 0 0 0-.29.4399l-2.2055 6.748H7.5375l-2.2057-6.748a.8573.8573 0 0 0-.29-.4412.8748.8748 0 0 0-.9997-.0537.8585.8585 0 0 0-.3362.4049L.4332 9.5015l-.0325.0862a6.0657 6.0657 0 0 0 2.0119 7.0105l.0113.0087.03.0213 4.976 3.7264 2.462 1.8633 1.4995 1.1321a1.0085 1.0085 0 0 0 1.2197 0l1.4995-1.1321 2.4619-1.8633 5.006-3.7489.0125-.01a6.0682 6.0682 0 0 0 2.0094-7.003z",
  address: "https://gitlab.com",
  pull: { name: "merge request", short: "MR", sign: "!" },
  // Whether one may approve one's own is a setting there, and it says so if not.
  reviews: { verdicts: ["comment", "approve"], ofOwn: ["comment", "approve"] },
  updatesBy: ["rebase"],
  issuesIn: "repository",
  searchedBy: {
    name: "Address of a list with its filters",
    example: "https://gitlab.com/acme/app/-/issues?label_name[]=bug",
  },
  pages: [
    {
      kind: "pull",
      path: String.raw`^/(?<repository>.+?)/(?:-/)?merge_requests/(?<number>\d+)(?=/|$)(?<changes>/diffs(?=/|$))?`,
    },
    { kind: "issue", path: String.raw`^/(?<repository>.+?)/(?:-/)?(?:issues|work_items)/(?<number>\d+)(?=/|$)` },
  ],
  commits: [String.raw`^/(?<repository>.+?)/(?:-/)?commit/(?<commit>[0-9a-f]{7,64})(?=/|$)`],
  files: "-/blob",
  repositories: "^/(?<repository>[^/]+/.+?)(?=/-/|/?$)",
  pictures: {
    here: String.raw`^/(?:-/project/\d+|.+?)/(?:uploads/[0-9a-f]{32}/[^/]+|(?:-/)?raw/.+)$`,
    within: "^/uploads/",
  },
  service: ServiceId.make("gitlab"),
};

/** The access level from which on one may push. */
const DEVELOPER = 30;
/** As many people are offered to choose from. */
const PEOPLE = 20;
/** As many branches are. */
const BRANCHES = 30;

/** The part of what an account may ask that is kept for agents and the person. */
const RESERVE = 0.5;

const count = counting("ratelimit", () => "API");

export const makeAdapter = Effect.fn("makeGitLabAdapter")(function* () {
  const http = HttpClient.tap(yield* HttpClient.HttpClient, count);
  const { listen, hears, learn, read } = yield* makeEvents();
  const { marks, checks } = makeMarks(http, learn);

  const jobsOnce = yield* makeJobsOnce();
  /** Whose tokens these are, which the lists ask for once a minute. */
  const ids = new Map<string, number>();
  const idOf = Effect.fnUntraced(function* ({ address, token }: Host) {
    const key = `${address} ${Redacted.value(token)}`;
    const id = ids.get(key) ?? (yield* Users.getUser2({})).id;
    if (id !== undefined) {
      ids.set(key, id);
    }
    return id;
  });

  /** Runs what asks GitLab, as whom the host says. */
  const asking = ({ address, token }: Host) =>
    askingHost({ name: "GitLab", http, own: credentials({ token, baseUrl: address }), retry: Retry.Retry });

  return {
    forge: FORGE,
    people: {
      areNamesKept: true,
      lookUp: (host, id) =>
        asking(host)(Users.getUser({ id: Number(id) })).pipe(
          Effect.map(namedOf),
          Effect.flatMap(([named]) =>
            named === undefined
              ? Effect.fail(new ForgeProblem({ reason: { _tag: "Missing" }, detail: "GitLab has nobody with this ID" }))
              : Effect.succeed(named),
          ),
        ),
      search: (host, words) =>
        asking(host)(Users.getUsers({ search: words, active: true, per_page: PEOPLE })).pipe(
          Effect.map((found) => found.flatMap(namedOf)),
        ),
      write: ({ handle }, label) => (handle ? `@${handle}` : label),
      // GitLab lets nobody show one that they have not confirmed.
      confirmedAddress: (host, id) =>
        Effect.map(
          asking(host)(Users.getUser({ id: Number(id) })),
          ({ public_email: address }) => address || undefined,
        ),
    },
    me: (host) => Effect.map(asking(host)(Users.getUser2({})), personOf),
    access: (at) =>
      Projects.getProject({ id: at.repository }).pipe(
        Effect.map(({ permissions, archived }) => {
          // Numbers, though the client says that they are texts.
          const levels = [permissions?.project_access?.access_level, permissions?.group_access?.access_level];
          return archived !== true && Math.max(...levels.map((level) => Number(level ?? 0))) >= DEVELOPER
            ? "write"
            : "read";
        }),
        asking(at),
      ),
    picture: (at, { address, range }) =>
      pictureFrom({ http, name: "GitLab", token: at.token, range, places: placesOfPicture(at, address) }),
    uploads: {
      terms: (at) => asking(at)(terms(at.repository)),
      put: (at, picture) => putPicture(http, at, picture),
    },
    say: (at, { body, discussion }) => {
      const of = { id: at.repository, noteable_id: at.number, body };
      const kind = at.kind === "pull" ? "merge_requests" : "issues";
      const page = UrlPath.make`${UrlPath.raw(at.address)}/${UrlPath.segments(at.repository)}/-/${kind}/${at.number}`;
      const said = (note: Note) => commentOf(note, page);

      return at.kind === "issue"
        ? Notes.createProjectIssueNote(of).pipe(Effect.map(said), asking(at))
        : discussion === undefined
          ? Notes.createProjectMergeRequestNote(of).pipe(Effect.map(said), asking(at))
          : Discussions.createProjectMergeRequestDiscussionNote({ ...of, discussion_id: discussion }).pipe(
              Effect.map(said),
              asking(at),
            );
    },
    labels: (at) =>
      upTo(Labels.getProjectLabels.items({ id: at.repository, per_page: 100 }), LABELS).pipe(
        Effect.map((labels) =>
          labels.flatMap(({ name, color = null }) => (name === undefined ? [] : [{ name, color }])),
        ),
        asking(at),
      ),
    candidates: (at, text) =>
      Projects.getProjectUsers({
        id: at.repository,
        ...(text === "" ? {} : { search: text }),
        per_page: PEOPLE,
      }).pipe(
        Effect.map((found) => found.map(personOf)),
        asking(at),
      ),
    issues: {
      update: (at, change) => asking(at)(updateIssue(at, change)),
      list: (at, filter) => asking(at)(listIssues(at, filter)),
      mine: (host) => asking(host)(readMyIssues),
      create: (at, wanted) => asking(at)(createIssue(at, wanted)),
      read: (at) => asking(at)(readIssue(at)),
    },
    code: {
      pulls: Effect.fnUntraced(function* (at, filter) {
        const me = filter.awaitsMe === true ? (yield* asking(at)(Users.getUser2({}))).id : undefined;
        return yield* asking(at)(listPulls(at, filter, me));
      }),
      rerun: (at, check, was?: AsSeen) => asking(at)(rerun(at, check, was)),
      branches: (at, text) =>
        Branches.getProjectRepositoryBranches({
          id: at.repository,
          ...(text === "" ? {} : { search: text }),
          per_page: BRANCHES,
        }).pipe(
          Effect.map((found) => found.flatMap(({ name }) => name ?? [])),
          asking(at),
        ),
      review: (at, said) => asking(at)(review(at, said)),
      numbered: (at) =>
        Effect.map(
          Effect.all(
            [
              MergeRequests.getProjectMergeRequest({ id: at.repository, merge_request_iid: at.number }).pipe(
                Effect.map((merge) => numberedOf(pullOf(merge), "pull")),
                asking(at),
                ifThere,
              ),
              Projects.getProjectIssue({ id: at.repository, issue_iid: at.number }).pipe(
                Effect.map((issue) => numberedOf(issueOf(issue), "issue")),
                asking(at),
                ifThere,
              ),
            ],
            { concurrency: 2 },
          ),
          (all) => all.flat(),
        ),
      pull: (at: ItemAt, options?: { readonly isLook: boolean }) =>
        Effect.andThen(options?.isLook === true ? read(at) : Effect.void, asking(at)(readPull(at, jobsOnce))),
      marks,
      listen,
      hears,
      reserve: RESERVE,
      mine: Effect.fnUntraced(function* (host: Host) {
        const list = yield* asking(host)(Effect.flatMap(idOf(host), readMine));
        const results = yield* Effect.orElseSucceed(checks(host, list.items), () => undefined);
        const items = list.items.map((item, index) => {
          const checked = results?.[index];
          return checked === undefined ? item : { ...item, checked };
        });
        return { ...list, items };
      }),
      files: (at) => asking(at)(readFiles(at)),
      pushes: (at) => asking(at)(readPushes(at)),
      compare: (at, range) => asking(at)(compare(at, range)),
      commit: (at) => asking(at)(readCommit(at)),
      file: (at) =>
        wholeFrom({
          http,
          name: "GitLab",
          token: at.token,
          at: HttpClientRequest.get(
            UrlPath.make`${UrlPath.raw(at.address)}/api/v4/projects/${at.repository}/repository/files/${at.path}/raw?ref=${at.commit}`,
          ),
        }),
      checkLog: (at, check, wanted) =>
        logOf({
          http,
          name: "GitLab",
          token: at.token,
          check,
          wanted,
          meaning: () => Effect.sync(makeMeaning),
          at: (job) => UrlPath.make`${UrlPath.raw(at.address)}/api/v4/projects/${at.repository}/jobs/${job}/trace`,
        }),
      openPull: Effect.fn("GitLab.openPull")((at, wanted) => asking(at)(openPull(at, wanted))),
      discuss: Effect.fn("GitLab.discuss")((at, said) => asking(at)(discussOnPull(at, said))),
      resolve: (at, { discussion, isResolved }) =>
        Effect.asVoid(
          asking(at)(
            Discussions.putProjectMergeRequestDiscussion({
              id: at.repository,
              noteable_id: at.number,
              discussion_id: discussion,
              resolved: isResolved,
            }),
          ),
        ),
      update: (at, { isStacked, ...change }) =>
        isStacked === undefined
          ? asking(at)(updatePull(at, change))
          : Effect.fail(
              new ForgeProblem({
                reason: { _tag: "Refused" },
                detail:
                  "GitLab has no stacks to set: it makes them itself, of merge requests into each other's branches.",
              }),
            ),
      merge: (at, { method, commit }) =>
        MergeRequests.putProjectMergeRequestMerge({
          id: at.repository,
          merge_request_iid: at.number,
          squash: method === "squash",
          sha: commit,
        }).pipe(Effect.as("merged" as const), asking(at)),
      mergeLater: ({ repository: id, number, ...host }, how) =>
        how === null
          ? dontMerge(http, { ...host, repository: id, number }, asking(host))
          : Effect.asVoid(
              asking(host)(
                MergeRequests.putProjectMergeRequestMerge({
                  id,
                  merge_request_iid: number,
                  squash: how.method === "squash",
                  sha: how.commit,
                  auto_merge: true,
                  // What it was called up to 17.10.
                  merge_when_pipeline_succeeds: true,
                }),
              ),
            ),
      terms: (at) =>
        Projects.getProject({ id: at.repository }).pipe(
          Effect.map(({ squash_option: squashing }) => ({
            methods:
              squashing === "always"
                ? (["squash"] as const)
                : squashing === "never"
                  ? (["merge"] as const)
                  : (["merge", "squash"] as const),
            canWait: true,
          })),
          asking(at),
        ),
      updateBranch: (at, { commit }) => asking(at)(rebase(at, commit)),
      headBranch: (at, name) => asking(at)(headBranch(at, name)),
      deleteBranch: (at, branch) => asking(at)(deleteBranch(at, branch)),
      restoreBranch: (at, branch) => asking(at)(restoreBranch(at, branch)),
      revert: (at) => asking(at)(revert(at)),
    },
    comments: {
      edit: Effect.fn("GitLab.editComment")(function* (at, { body, was }) {
        const of = { id: at.repository, noteable_id: at.number, note_id: Number(at.comment) };
        const editing = Effect.gen(function* () {
          const now = yield* at.kind === "pull" ? Notes.getProjectMergeRequestNote(of) : Notes.getProjectIssueNote(of);
          yield* asSeen({ body: was }, { title: "", body: now.body ?? "" });
          yield* at.kind === "pull"
            ? Notes.putProjectMergeRequestNote({ ...of, body })
            : Notes.putProjectIssueNote({ ...of, body });
        });
        yield* asking(at)(editing);
      }),
      remove: (at) => {
        const of = { id: at.repository, noteable_id: at.number, note_id: Number(at.comment) };
        return Effect.asVoid(
          asking(at)(at.kind === "pull" ? Notes.deleteProjectMergeRequestNote(of) : Notes.deleteProjectIssueNote(of)),
        );
      },
    },
    searches: {
      all: (host, query) => asking(host)(Effect.map(findAll(host, query), (all) => all.map(foundOf))),
      find: (host, wanted) => asking(host)(Effect.map(find(wanted), listedFound)),
    },
    repos: {
      releasesAs: [],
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
        const place = UrlPath.make`${UrlPath.raw(at.address)}/api/v4/projects/${at.repository}/jobs/${id}/artifacts`;
        return storedFrom({
          http,
          name: "GitLab",
          token: at.token,
          range: undefined,
          places: [HttpClientRequest.get(place)],
          what: "artifact",
        });
      },
    },
  } satisfies ForgeAdapter;
});

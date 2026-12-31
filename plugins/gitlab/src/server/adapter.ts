import { credentials } from "@distilled.cloud/gitlab";
import * as Retry from "@distilled.cloud/gitlab/Retry";
import * as Branches from "@distilled.cloud/gitlab/branches";
import * as Commits from "@distilled.cloud/gitlab/commits";
import * as Jobs from "@distilled.cloud/gitlab/ci_jobs";
import * as Discussions from "@distilled.cloud/gitlab/discussions";
import * as Approvals from "@distilled.cloud/gitlab/merge_request_approvals";
import * as AllIssues from "@distilled.cloud/gitlab/issues";
import * as Labels from "@distilled.cloud/gitlab/labels";
import * as MergeRequests from "@distilled.cloud/gitlab/merge_requests";
import * as Notes from "@distilled.cloud/gitlab/notes";
import * as Pipelines from "@distilled.cloud/gitlab/pipelines";
import * as Projects from "@distilled.cloud/gitlab/projects";
import * as Users from "@distilled.cloud/gitlab/users";
import { ServiceId } from "@loft/domain/Connection";
import type {
  AddedAndRemoved,
  ForgeAdapter,
  Found,
  Host,
  IssueChange,
  ItemAt,
  Named,
  PullChange,
  UnplacedMine,
  UnplacedMyIssue,
} from "@loft/plugin-coding/contract/Adapters";
import {
  ForgeKind,
  ForgeProblem,
  hasFailed,
  isOver,
  personNamed,
  splitMessage,
} from "@loft/plugin-coding/contract/Forge";
import { counting } from "@loft/plugin-coding/contract/counting";
import type {
  AsSeen,
  Comment,
  Entry,
  Forge,
  MyPull,
  Person,
  Pull,
  PullFile,
  PullState,
} from "@loft/plugin-coding/contract/Forge";
import {
  LABELS,
  LISTED,
  MOST,
  asSeen,
  asking as askingHost,
  inOrder,
  logOf,
  saidOf,
  upTo,
  pictureFrom,
  wholeFrom,
} from "@loft/plugin-coding/contract/adapting";
import type { UnplacedFound } from "@loft/plugin-coding/contract/finding";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import { deleteBranch, headBranch, rebase, restoreBranch, revert } from "./branches.ts";
import { dontMerge } from "./dontMerge.ts";
import { find } from "./finding.ts";
import { findAll } from "./found.ts";
import { makeMeaning } from "./jobLog.ts";
import { makeMarks } from "./marks.ts";
import { checkOf, jobsOf, time } from "./pipelines.ts";
import { placesOfPicture } from "./pictures.ts";
import { repos } from "./repos.ts";
import { discuss, review } from "./review.ts";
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

interface User {
  readonly id?: number | undefined;
  readonly username?: string | undefined;
  readonly name?: string | undefined;
  readonly avatar_url?: string | null | undefined;
}
/** GitLab says only of one whom it is asked for that they are a bot, but the tokens of projects and groups have names of a kind. */
const BOT = /^(?:project|group)_\d+_bot|^GitLab-Bot$|-bot$/i;
const personOf = ({ id, username = "", name, avatar_url: avatarUrl }: User): Person => ({
  login: username,
  name: name ?? null,
  avatarUrl: avatarUrl ?? null,
  isBot: BOT.test(username),
  ...(id === undefined ? {} : { known: { id: String(id) } }),
});
const namedOf = ({ id, username, name, bot }: User & { readonly bot?: boolean | undefined }): ReadonlyArray<Named> =>
  id === undefined ? [] : [{ id: String(id), handle: username, name, ...(bot === undefined ? {} : { isBot: bot }) }];
const authorOf = (user: User | null | undefined): Person | null =>
  user === null || user === undefined ? null : personOf(user);

const stateOf = (state: string | undefined, isDraft: boolean): PullState =>
  state === "merged" ? "merged" : state === "closed" ? "closed" : isDraft ? "draft" : "open";

interface Titled {
  readonly iid?: number | undefined;
  readonly web_url?: string | undefined;
  readonly title?: string | undefined;
  readonly author?: User | undefined;
  readonly labels?: ReadonlyArray<string> | undefined;
  readonly created_at?: string | undefined;
  readonly updated_at?: string | undefined;
}
const titled = (item: Titled) => ({
  number: item.iid ?? 0,
  url: item.web_url ?? "",
  title: item.title ?? "",
  author: authorOf(item.author),
  labels: (item.labels ?? []).map((name) => ({ name, color: null })),
  createdAt: time(item.created_at),
  updatedAt: time(item.updated_at),
});
const pullOf = (read: MergeRequests.APIEntitiesMergeRequestBasic | MergeRequests.APIEntitiesMergeRequest) => ({
  ...titled(read),
  state: stateOf(read.state, read.draft ?? false),
  head: read.source_branch ?? "",
  base: read.target_branch ?? "",
});
const issueOf = (read: Projects.APIEntitiesIssue | Projects.APIEntitiesIssueDetails) => ({
  ...titled(read),
  state: read.state === "closed" ? ("closed" as const) : ("open" as const),
  assignees: (read.assignees ?? []).map(personOf),
});

const foundOf = ({ kind, read }: Effect.Success<ReturnType<typeof findAll>>[number]): Found => ({
  ...titled(read),
  id: String(read.id),
  kind,
  repository: (read.references?.full ?? "").replace(/[#!]\d+$/, ""),
});

/** Several requests may have found the same one. */
const listedFound = ({ found, unused, isAll }: Effect.Success<ReturnType<typeof find>>): UnplacedFound => {
  const all = [
    ...new Map(
      found.map((one) => {
        const { createdAt: _createdAt, ...item } = titled(one.read);
        const { repository } = foundOf(one);
        const state = stateOf(one.read.state, one.kind === "pull" && (one.read.draft ?? false));
        return [`${repository} ${item.number}`, { ...item, repository, state }] as const;
      }),
    ).values(),
  ].toSorted((one, other) => other.updatedAt - one.updatedAt);
  return { total: isAll ? all.length : null, isPartial: false, unused, items: all.slice(0, LISTED) };
};

const mergingOf = (
  { has_conflicts: hasConflicts, detailed_merge_status: status = "" }: MergeRequests.APIEntitiesMergeRequest,
  state: PullState,
): Pull["merging"] => {
  if (isOver(state) || ["", "unchecked", "checking", "preparing", "approvals_syncing"].includes(status)) {
    return "unknown";
  }
  return hasConflicts === true || status === "conflict" ? "conflicts" : status === "mergeable" ? "possible" : "blocked";
};

interface Note {
  readonly id?: number | undefined;
  readonly author?: User | undefined;
  readonly body?: string | undefined;
  readonly created_at?: string | undefined;
}
const commentOf = (note: Note, page: string): Comment => ({
  id: String(note.id),
  author: authorOf(note.author),
  body: note.body ?? "",
  at: time(note.created_at),
  url: `${page}#note_${note.id}`,
});

/** Where a comment on code is, which the client does not say. */
const Position = Schema.Struct({
  new_path: Schema.optional(Schema.NullOr(Schema.String)),
  old_path: Schema.optional(Schema.NullOr(Schema.String)),
  new_line: Schema.optional(Schema.NullOr(Schema.Int)),
  old_line: Schema.optional(Schema.NullOr(Schema.Int)),
  head_sha: Schema.optional(Schema.NullOr(Schema.String)),
});
const decodePosition = Schema.decodeUnknownOption(Position);

const entriesOf = (
  discussion: Discussions.APIEntitiesDiscussion,
  { page, commit }: { readonly page: string; readonly commit: string },
): ReadonlyArray<Entry> => {
  // GitLab writes down as notes too what happened: who pushed, who changed a label.
  const notes = (discussion.notes ?? []).filter(({ system = false }) => !system);
  const comments = notes.map((note) => commentOf(note, page));
  const position = Option.getOrUndefined(decodePosition(notes[0]?.position));
  if (position === undefined) {
    return saidOf(comments);
  }
  return [
    {
      _tag: "Discussion",
      id: discussion.id ?? "",
      path: position.new_path ?? position.old_path ?? "",
      line: position.new_line ?? position.old_line ?? null,
      side: (position.new_line ?? null) === null && (position.old_line ?? null) !== null ? "old" : "new",
      isResolved:
        notes.some(({ resolvable = false }) => resolvable) && notes.every(({ resolved }) => resolved !== false),
      isOutdated: position.head_sha !== commit,
      comments,
    },
  ];
};

/** The commits that changes are between. */
interface Between {
  readonly before: string | undefined;
  readonly now: string | undefined;
}
const fileOf = (diff: MergeRequests.APIEntitiesDiff, { before, now }: Between): PullFile => {
  const commit = diff.deleted_file === true ? before : now;
  const { diff: patch = "", old_path: from = null, new_path: path = "" } = diff;
  const isLeftOut = diff.too_large === true || diff.collapsed === true;
  const lines = (sign: string) => patch.split("\n").filter((line) => line.startsWith(sign)).length;
  return {
    path,
    from: diff.renamed_file === true ? from : null,
    kind:
      diff.new_file === true
        ? "Added"
        : diff.deleted_file === true
          ? "Deleted"
          : diff.renamed_file === true
            ? "Renamed"
            : "Modified",
    added: isLeftOut ? null : lines("+"),
    removed: isLeftOut ? null : lines("-"),
    patch: patch === "" ? null : patch,
    ...(commit === undefined ? {} : { commit }),
  };
};

const readPull = Effect.fn("GitLab.pull")(function* ({ repository: id, number }: ItemAt) {
  const of = { id, merge_request_iid: number };
  const read = yield* MergeRequests.getProjectMergeRequest(of);
  const pipeline = read.head_pipeline;
  const [discussions, approvals, jobs] = yield* Effect.all(
    [
      upTo(Discussions.getProjectMergeRequestDiscussions.items({ id, noteable_id: number, per_page: 100 })),
      Approvals.getProjectMergeRequestApprovals(of),
      pipeline?.id === undefined
        ? Effect.succeed([])
        : // That of a fork runs there.
          jobsOf(String(pipeline.project_id ?? id), pipeline.id),
    ],
    { concurrency: "unbounded" },
  );
  const pull = pullOf(read);
  const commit = read.sha ?? "";
  const checks = jobs.map(checkOf);
  const approvedBy = approvals.approved_by ?? [];
  return {
    ...pull,
    body: read.description ?? "",
    commit,
    commits: null,
    files: Number.parseInt(read.changes_count ?? "0", 10),
    added: null,
    removed: null,
    reviewed:
      (approvals.approvals_left ?? 0) > 0
        ? ("required" as const)
        : approvedBy.length > 0
          ? ("approved" as const)
          : null,
    reviewers: (read.reviewers ?? []).map(personOf),
    assignees: (read.assignees ?? []).map(personOf),
    merging: mergingOf(read, pull.state),
    isFromFork: read.source_project_id !== read.target_project_id,
    isBehind: read.detailed_merge_status === "need_rebase",
    ...(read.merge_when_pipeline_succeeds === true
      ? { mergesBy: read.squash === true ? ("squash" as const) : ("merge" as const) }
      : {}),
    // The first one is taken where nobody says how, so it is what the settings of the project come to.
    methods: read.squash_on_merge === true ? (["squash", "merge"] as const) : (["merge", "squash"] as const),
    checks: [
      ...checks,
      // It can fail without a job that did: in one that it started, or as its settings are wrong.
      ...(pipeline?.status === "failed" && !checks.some(hasFailed)
        ? [
            {
              id: `pipeline:${pipeline.id}`,
              name: "Pipeline",
              state: "failure" as const,
              description: null,
              url: pipeline.web_url ?? null,
              took: null,
              hasLog: false,
            },
          ]
        : []),
    ],
    entries: inOrder([
      ...discussions.flatMap((discussion) => entriesOf(discussion, { page: pull.url, commit })),
      ...approvedBy.map(({ user, approved_at: at }): Entry => ({
        _tag: "Reviewed",
        verdict: "approved",
        comment: {
          id: `approval:${user?.username}`,
          author: authorOf(user),
          body: "",
          at: time(at ?? read.updated_at),
          url: null,
          stays: "asItIs",
        },
      })),
    ]),
  };
});

const seenOf = ({
  title = "",
  description,
  sha,
}: Pick<MergeRequests.APIEntitiesMergeRequest, "title" | "description" | "sha">) => ({
  title,
  body: description ?? "",
  commit: sha ?? undefined,
});

/** Runs a job again, or all that failed. */
const rerun = Effect.fn("GitLab.rerun")(function* (
  { repository: id, number }: ItemAt,
  check: string | undefined,
  was?: AsSeen,
) {
  const read = yield* MergeRequests.getProjectMergeRequest({ id, merge_request_iid: number });
  yield* asSeen(was, seenOf(read));
  const { head_pipeline: pipeline } = read;
  const project = String(pipeline?.project_id ?? id);
  const jobs = pipeline?.id === undefined ? [] : (yield* jobsOf(project, pipeline.id)).map(checkOf);
  const wanted = jobs.filter((job) => (check === undefined ? hasFailed(job) : job.id === check));
  if (pipeline?.id === undefined || (wanted.length === 0 && (check !== undefined || pipeline.status !== "failed"))) {
    return yield* new ForgeProblem({
      reason: "Refused",
      detail: check === undefined ? "No check of its last commit has failed." : "Its last commit has no such check.",
    });
  }
  yield* check === undefined
    ? Pipelines.createProjectPipelineRetry({ id: project, pipeline_id: pipeline.id })
    : Jobs.createProjectJobRetry({ id: project, job_id: Number(check) });
  // It can have failed without a job that did.
  return wanted.length === 0 ? ["Pipeline"] : wanted.map(({ name }) => name);
});

/** Open ones wherever they are, the last changed first. Only one that is read by itself says how its pipeline is. */
const listed = (why: MyPull["why"], wanted: Pick<MergeRequests.GetMergeRequestsRequest, "scope" | "reviewer_id">) =>
  upTo(
    MergeRequests.getMergeRequests.items({
      ...wanted,
      state: "opened",
      order_by: "updated_at",
      sort: "desc",
      per_page: LISTED,
    }),
    LISTED,
  ).pipe(
    Effect.map((all) =>
      all.map((read): UnplacedMine => {
        const { number, url, title, author, labels, updatedAt, state, head } = pullOf(read);
        return {
          number,
          url,
          title,
          author: why === "own" ? null : author,
          updatedAt,
          state,
          head,
          repository: (read.references?.full ?? "").replace(/!\d+$/, ""),
          why,
          labels,
          merging: mergingOf(read, state),
        };
      }),
    ),
  );

const readMine = Effect.gen(function* () {
  const { id } = yield* Users.getUser2({});
  const all = yield* Effect.all(
    [
      ...(id === undefined ? [] : [listed("asked", { scope: "all", reviewer_id: id })]),
      listed("own", { scope: "created_by_me" }),
      listed("other", { scope: "assigned_to_me" }),
    ],
    { concurrency: "unbounded" },
  );
  return { items: all.flat(), isPartial: false };
});

/** Open ones wherever they are, the last changed first. */
const listedIssues = (why: UnplacedMyIssue["why"], scope: "assigned_to_me" | "created_by_me") =>
  upTo(
    AllIssues.getIssues.items({ scope, state: "opened", order_by: "updated_at", sort: "desc", per_page: LISTED }),
    LISTED,
  ).pipe(
    Effect.map((all) =>
      all.map((read) =>
        Object.assign(issueOf(read), { why, repository: (read.references?.full ?? "").replace(/#\d+$/, "") }),
      ),
    ),
  );

/** GitLab can't leave out of what somebody made what is assigned to them, so that is there twice. */
const readMyIssues = Effect.map(
  Effect.all([listedIssues("assigned", "assigned_to_me"), listedIssues("own", "created_by_me")], {
    concurrency: "unbounded",
  }),
  (all) => ({ items: all.flat(), isPartial: false }),
);

/** What makes a merge request a draft, at the beginning of its title. */
const DRAFT = /^(?:\s*(?:\[draft\]|\(draft\)|draft:))+\s*/i;

const same = (one: string | undefined, other: string) => one?.toLowerCase() === other.toLowerCase();

/** GitLab takes only all of them at once, by their IDs. */
const idsWith = Effect.fnUntraced(function* (before: ReadonlyArray<User>, { add, remove }: AddedAndRemoved) {
  const added = yield* Effect.forEach(
    add.filter((name) => !before.some(({ username }) => same(username, name))),
    Effect.fnUntraced(function* (name) {
      const [found] = yield* Users.getUsers({ username: name });
      return found?.id ?? (yield* new ForgeProblem({ reason: "Refused", detail: `GitLab has nobody called ${name}.` }));
    }),
    { concurrency: 4 },
  );
  const left = before.flatMap(({ id, username }) =>
    id === undefined || remove.some((name) => same(username, name)) ? [] : [id],
  );
  const ids = [...left, ...added];
  // So it is told that there is to be nobody.
  return ids.length === 0 ? [0] : ids;
});

/** Without a paid plan it has one of each, and says nothing of the others. */
const mustHave = (wanted: AddedAndRemoved | undefined, now: ReadonlyArray<User> | undefined, as: string) => {
  const left = (wanted?.add ?? []).filter((name) => !(now ?? []).some(({ username }) => same(username, name)));
  return left.length === 0
    ? Effect.void
    : Effect.fail(
        new ForgeProblem({
          reason: "Refused",
          detail: `GitLab changed all but this: it did not take ${left.join(", ")} as ${as}. Without a paid plan it has only one.`,
        }),
      );
};

const changeOf = ({ body, state, labels }: IssueChange) => ({
  ...(body === undefined ? {} : { description: body }),
  ...(state === undefined ? {} : { state_event: state === "open" ? "reopen" : "close" }),
  ...(labels === undefined || labels.add.length === 0 ? {} : { add_labels: [...labels.add] }),
  ...(labels === undefined || labels.remove.length === 0 ? {} : { remove_labels: [...labels.remove] }),
});

const updateIssue = Effect.fn("GitLab.updateIssue")(function* (
  { repository: id, number }: ItemAt,
  { was, title, assignees, ...change }: IssueChange,
) {
  const of = { id, issue_iid: number };
  const read = assignees === undefined && was === undefined ? undefined : yield* Projects.getProjectIssue(of);
  yield* asSeen(was, { title: read?.title ?? "", body: read?.description ?? "" });
  const now = yield* Projects.putProjectIssue({
    ...of,
    ...changeOf(change),
    ...(title === undefined ? {} : { title }),
    ...(assignees === undefined ? {} : { assignee_ids: yield* idsWith(read?.assignees ?? [], assignees) }),
  });
  yield* mustHave(assignees, now.assignees, "assignee");
  return issueOf(now);
});

const updatePull = Effect.fn("GitLab.updatePull")(function* (
  { repository: id, number }: ItemAt,
  { was, title, base, isDraft, assignees, reviewers, ...change }: PullChange,
) {
  const of = { id, merge_request_iid: number };
  const read = yield* MergeRequests.getProjectMergeRequest(of);
  yield* asSeen(was, seenOf(read));
  const { title: called = "" } = read;
  const wasDraft = read.draft ?? DRAFT.test(called);
  // Whether it is a draft is a part of the title, so another title would make it ready.
  const willBeDraft = isDraft ?? (wasDraft || DRAFT.test(title ?? ""));
  const plain = (title ?? called).replace(DRAFT, "");
  const now = yield* MergeRequests.putProjectMergeRequest({
    ...of,
    ...changeOf(change),
    ...(title === undefined && willBeDraft === wasDraft ? {} : { title: willBeDraft ? `Draft: ${plain}` : plain }),
    ...(base === undefined ? {} : { target_branch: base }),
    ...(assignees === undefined ? {} : { assignee_ids: yield* idsWith(read.assignees ?? [], assignees) }),
    ...(reviewers === undefined ? {} : { reviewer_ids: yield* idsWith(read.reviewers ?? [], reviewers) }),
  });
  yield* mustHave(reviewers, now.reviewers, "reviewer");
  yield* mustHave(assignees, now.assignees, "assignee");
  return {
    ...pullOf(now),
    reviewers: (now.reviewers ?? []).map(personOf),
    assignees: (now.assignees ?? []).map(personOf),
  };
});

const count = counting("ratelimit", () => "API");

export const makeAdapter = Effect.fn("makeGitLabAdapter")(function* () {
  const http = HttpClient.tap(yield* HttpClient.HttpClient, count);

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
              ? Effect.fail(new ForgeProblem({ reason: "Missing", detail: "GitLab has nobody with this ID" }))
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
      list: (at, { state, text, isMine = false }) =>
        Projects.getProjectIssues({
          id: at.repository,
          state: state === "open" ? "opened" : "closed",
          ...(text === undefined ? {} : { search: text }),
          ...(isMine ? { scope: "assigned_to_me" } : {}),
          order_by: "updated_at",
          sort: "desc",
          per_page: LISTED,
        }).pipe(
          Effect.map((found) => found.map(issueOf)),
          asking(at),
        ),
      mine: (host) => asking(host)(readMyIssues),
      create: (at, { title, body, labels, assignees }) =>
        Effect.gen(function* () {
          const ids = assignees.length === 0 ? undefined : yield* idsWith([], { add: assignees, remove: [] });
          const made = yield* Projects.createProjectIssue({
            id: at.repository,
            title,
            description: body,
            ...(labels.length === 0 ? {} : { labels: [...labels] }),
            ...(ids === undefined ? {} : { assignee_ids: ids }),
          });
          return issueOf(made);
        }).pipe(asking(at)),
      read: (at) => {
        const id = at.repository;
        return Effect.all(
          [
            Projects.getProjectIssue({ id, issue_iid: at.number }),
            // The last ones, if there are more: those are what is new.
            upTo(Notes.getProjectIssueNotes.items({ id, noteable_id: at.number, sort: "desc", per_page: 100 })),
          ],
          { concurrency: 2 },
        ).pipe(
          Effect.map(([read, notes]) => {
            const issue = issueOf(read);
            return {
              ...issue,
              body: read.description ?? "",
              entries: inOrder(
                saidOf(notes.filter(({ system = false }) => !system).map((note) => commentOf(note, issue.url))),
              ),
            };
          }),
          asking(at),
        );
      },
    },
    code: {
      pulls: Effect.fnUntraced(function* (at, { state, head, text, isMine = false, awaitsMe = false }) {
        const me = awaitsMe ? (yield* asking(at)(Users.getUser2({}))).id : undefined;
        return yield* MergeRequests.getProjectMergeRequests
          .items({
            id: at.repository,
            // Those that are merged are not among the closed ones for GitLab.
            ...(state === "open" ? { state: "opened" } : { state: "all" }),
            order_by: "updated_at",
            sort: "desc",
            per_page: state === "open" ? LISTED : 100,
            ...(head === undefined ? {} : { source_branch: head }),
            ...(text === undefined ? {} : { search: text }),
            ...(isMine ? { scope: "created_by_me" } : {}),
            ...(me === undefined ? {} : { reviewer_id: me }),
          })
          .pipe(
            Stream.take(MOST),
            // A fork may have a branch of the same name.
            Stream.filter((read) => head === undefined || read.source_project_id === read.target_project_id),
            Stream.map(pullOf),
            Stream.filter((pull) => (pull.state === "open" || pull.state === "draft") === (state === "open")),
            Stream.take(LISTED),
            Stream.runCollect,
            asking(at),
          );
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
      pull: (at) => asking(at)(readPull(at)),
      marks: makeMarks(http),
      mine: (host) => asking(host)(readMine),
      files: (at) => {
        const of = { id: at.repository, merge_request_iid: at.number };
        return Effect.all(
          [
            upTo(MergeRequests.getProjectMergeRequestDiffs.items({ ...of, per_page: 100 })),
            // Only this says between which commits they are.
            MergeRequests.getProjectMergeRequest(of),
          ],
          { concurrency: 2 },
        ).pipe(
          Effect.map(([files, { diff_refs: refs }]) =>
            files.map((file) =>
              fileOf(file, { before: refs?.base_sha ?? undefined, now: refs?.head_sha ?? undefined }),
            ),
          ),
          asking(at),
        );
      },
      commit: (at) => {
        const of = { id: at.repository, sha: at.commit };
        return Effect.all(
          [
            Commits.getProjectRepositoryCommit({ ...of, stats: true }),
            // One more, to know whether there are more.
            upTo(Commits.getProjectRepositoryCommitDiff.items({ ...of, per_page: 100 }), MOST + 1),
          ],
          { concurrency: 2 },
        ).pipe(
          Effect.map(([read, files]) => ({
            id: read.id ?? at.commit,
            url: read.web_url ?? "",
            ...splitMessage(read.message ?? read.title ?? ""),
            // It says no account of theirs.
            author: personNamed(read.author_name),
            at: time(read.committed_date ?? read.created_at),
            added: read.stats?.additions ?? null,
            removed: read.stats?.deletions ?? null,
            files: files
              .slice(0, MOST)
              .map((file) => fileOf(file, { before: read.parent_ids?.[0], now: read.id ?? undefined })),
            isCut: files.length > MOST,
          })),
          asking(at),
        );
      },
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
      openPull: Effect.fn("GitLab.openPull")(function* (at, { title, body, head, base, isDraft }) {
        const id = at.repository;
        const opening = Effect.gen(function* () {
          const into = base ?? (yield* Projects.getProject({ id })).default_branch ?? "main";
          return yield* MergeRequests.createProjectMergeRequest({
            id,
            title: isDraft ? `Draft: ${title}` : title,
            description: body,
            source_branch: head,
            target_branch: into,
          });
        });
        const { number, url } = titled(yield* asking(at)(opening));
        return { number, url };
      }),
      discuss: Effect.fn("GitLab.discuss")(function* (at, said) {
        const saying = Effect.gen(function* () {
          const pull = yield* MergeRequests.getProjectMergeRequest({ id: at.repository, merge_request_iid: at.number });
          return { note: yield* discuss(at, pull, said), page: titled(pull).url };
        });
        const { note, page } = yield* asking(at)(saying);
        return note === undefined
          ? yield* new ForgeProblem({ reason: "Unavailable", detail: "GitLab did not say what became of the comment" })
          : commentOf(note, page);
      }),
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
                reason: "Refused",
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
    },
  } satisfies ForgeAdapter;
});

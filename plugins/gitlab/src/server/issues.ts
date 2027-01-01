import * as AllIssues from "@distilled.cloud/gitlab/issues";
import * as Notes from "@distilled.cloud/gitlab/notes";
import * as Projects from "@distilled.cloud/gitlab/projects";
import type {
  ForgeAdapter,
  IssueChange,
  ItemAt,
  RepositoryAt,
  UnplacedMyIssue,
} from "@loft/plugin-coding/contract/Adapters";
import { LISTED, asSeen, inOrder, saidOf, upTo } from "@loft/plugin-coding/contract/adapting";
import * as Effect from "effect/Effect";

import { changeOf, commentOf, idsWith, issueOf, mustHave } from "./mapping.ts";

type IssuesAdapter = NonNullable<ForgeAdapter["issues"]>;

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
export const readMyIssues = Effect.map(
  Effect.all([listedIssues("assigned", "assigned_to_me"), listedIssues("own", "created_by_me")], {
    concurrency: "unbounded",
  }),
  (all) => ({ items: all.flat(), isPartial: false }),
);

export const listIssues = (at: RepositoryAt, { state, text, isMine = false }: Parameters<IssuesAdapter["list"]>[1]) =>
  Projects.getProjectIssues({
    id: at.repository,
    state: state === "open" ? "opened" : "closed",
    ...(text === undefined ? {} : { search: text }),
    ...(isMine ? { scope: "assigned_to_me" } : {}),
    order_by: "updated_at",
    sort: "desc",
    per_page: LISTED,
  }).pipe(Effect.map((found) => found.map(issueOf)));

export const createIssue = (
  at: RepositoryAt,
  { title, body, labels, assignees }: Parameters<IssuesAdapter["create"]>[1],
) =>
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
  });

export const readIssue = (at: ItemAt) => {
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
  );
};

export const updateIssue = Effect.fn("GitLab.updateIssue")(function* (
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

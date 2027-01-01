import { GitHub } from "@distilled.cloud/github/GraphQL";
import { Query } from "@distilled.cloud/core/query";
import * as Issues from "@distilled.cloud/github/issues";
import * as Pulls from "@distilled.cloud/github/pulls";
import type { IssueChange, ItemAt, PullChange } from "@loft/plugin-coding/contract/Adapters";
import { ForgeProblem } from "@loft/plugin-coding/contract/Forge";
import { asSeen } from "@loft/plugin-coding/contract/adapting";
import { answered } from "@loft/plugin-coding/contract/problem";
import * as Effect from "effect/Effect";

import { issueOf, itemOf, personOf, placeOf } from "./meant.ts";
import { stackOnto, unstack } from "./stacks.ts";

// GitHub has a request for each thing that can be changed, and none for all of them.

// The REST API has no way to do these.
const toDraft = Query.fn((pullRequestId: string) =>
  GitHub.convertPullRequestToDraft({ input: { pullRequestId } }).pipe(Query.map((done) => done.clientMutationId)),
);
const toReady = Query.fn((pullRequestId: string) =>
  GitHub.markPullRequestReadyForReview({ input: { pullRequestId } }).pipe(Query.map((done) => done.clientMutationId)),
);

const NONE = { add: [], remove: [] };
const same = (one: string, other: string) => one.toLowerCase() === other.toLowerCase();
/** GitHub fails if it is to take away what is not there. */
const thereOf = (there: ReadonlyArray<string>, names: ReadonlyArray<string>) =>
  there.filter((one) => names.some((name) => same(one, name)));

/** Does one after another. If one fails, it is said what is done already, as that stays. */
const makeSteps = () => {
  const done: Array<string> = [];
  return <A, E extends { readonly _tag: string; readonly message: string }, R>(
    what: string,
    isWanted: boolean,
    step: Effect.Effect<A, E, R>,
  ) =>
    isWanted
      ? step.pipe(
          answered("GitHub"),
          Effect.catchTag("ForgeProblem", (problem) =>
            done.length === 0
              ? problem
              : new ForgeProblem({
                  reason: problem.reason,
                  detail: `${problem.detail} Changed before that: ${done.join(", ")}.`,
                  ...(problem.wait === undefined ? {} : { wait: problem.wait }),
                }),
          ),
          Effect.tap(() =>
            Effect.sync(() => {
              done.push(what);
            }),
          ),
          Effect.asVoid,
        )
      : Effect.void;
};
type Step = ReturnType<typeof makeSteps>;

/** Labels and assignees, which a pull request has as an issue. */
const changeIssue = Effect.fnUntraced(function* (
  step: Step,
  at: ItemAt,
  { labels = NONE, assignees = NONE }: Pick<IssueChange, "labels" | "assignees">,
  before: { readonly labels: ReadonlyArray<string>; readonly assignees: ReadonlyArray<string> },
) {
  const of = { ...placeOf(at), issue_number: at.number };
  yield* step(
    "assignees",
    assignees.add.length > 0,
    Effect.gen(function* () {
      const now = yield* Issues.addAssignees({ ...of, assignees: [...assignees.add] });
      // It says nothing of those whom it does not take.
      const left = assignees.add.filter((name) => !(now.assignees ?? []).some(({ login }) => same(login, name)));
      return left.length === 0
        ? undefined
        : yield* new ForgeProblem({
            reason: { _tag: "Refused" },
            detail: `GitHub did not assign ${left.join(", ")} there.`,
          });
    }),
  );
  const unassigned = thereOf(before.assignees, assignees.remove);
  yield* step("assignees", unassigned.length > 0, Issues.removeAssignees({ ...of, assignees: unassigned }));
  yield* step("labels", labels.add.length > 0, Issues.addLabels({ ...of, body: { labels: [...labels.add] } }));
  yield* Effect.forEach(thereOf(before.labels, labels.remove), (name) =>
    step("labels", true, Issues.removeLabel({ ...of, name })),
  );
});

export const updateIssue = Effect.fn("GitHub.updateIssue")(function* (
  at: ItemAt,
  { was, title, body, state, ...change }: IssueChange,
) {
  const of = { ...placeOf(at), issue_number: at.number };
  const step = makeSteps();
  const read = yield* Issues.get(of);
  yield* asSeen(was, { title: read.title, body: read.body ?? "" });
  const before = issueOf(read);
  yield* changeIssue(step, at, change, {
    labels: before.labels.map(({ name }) => name),
    assignees: before.assignees.map(({ login }) => login),
  });
  const written = {
    ...(title === undefined ? {} : { title }),
    ...(body === undefined ? {} : { body }),
    ...(state === undefined ? {} : { state }),
  };
  yield* step("text", Object.keys(written).length > 0, Issues.update({ ...of, ...written }));
  return issueOf(yield* Issues.get(of));
});

const nowOf = (read: Pulls.PullRequest) => ({
  ...itemOf(read),
  reviewers: (read.requested_reviewers ?? []).map(personOf),
  assignees: (read.assignees ?? []).map(personOf),
});

export const updatePull = Effect.fn("GitHub.updatePull")(function* (
  at: ItemAt,
  { was, title, body, state, base, isDraft, isStacked, reviewers = NONE, ...change }: PullChange,
) {
  const of = { ...placeOf(at), pull_number: at.number };
  const step = makeSteps();
  const read = yield* Pulls.get(of);
  yield* asSeen(was, { title: read.title, body: read.body ?? "", commit: read.head.sha });
  const before = nowOf(read);
  yield* step("reviewers", reviewers.add.length > 0, Pulls.requestReviewers({ ...of, reviewers: [...reviewers.add] }));
  const unasked = thereOf(
    before.reviewers.map(({ login }) => login),
    reviewers.remove,
  );
  yield* step("reviewers", unasked.length > 0, Pulls.removeRequestedReviewers({ ...of, reviewers: unasked }));
  yield* changeIssue(step, at, change, {
    labels: before.labels.map(({ name }) => name),
    assignees: before.assignees.map(({ login }) => login),
  });
  yield* step(
    isDraft === true ? "that it is a draft" : "that it is ready",
    isDraft !== undefined && isDraft !== (read.draft ?? false),
    (isDraft === true ? toDraft : toReady)(read.node_id),
  );
  const written = {
    ...(title === undefined ? {} : { title }),
    ...(body === undefined ? {} : { body }),
    ...(base === undefined ? {} : { base }),
    ...(state === undefined ? {} : { state }),
  };
  // Its branch may be another one only once it is in no stack.
  yield* step("its stack", isStacked === false, unstack(at, read));
  yield* step("text", Object.keys(written).length > 0, Pulls.update({ ...of, ...written }));
  const into = base ?? read.base.ref;
  yield* step(
    "its stack",
    isStacked === true && (read.stack ?? null) === null,
    Effect.flatMap(stackOnto(at, at.number, into), (stack) =>
      stack === undefined
        ? new ForgeProblem({
            reason: { _tag: "Refused" },
            detail: `It cannot be stacked: ${into} is not the branch of an open pull request, or GitHub has no stacks there.`,
          })
        : Effect.void,
    ),
  );
  return nowOf(yield* Pulls.get(of));
});

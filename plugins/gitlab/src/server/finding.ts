import * as Issues from "@distilled.cloud/gitlab/issues";
import * as MergeRequests from "@distilled.cloud/gitlab/merge_requests";
import * as Projects from "@distilled.cloud/gitlab/projects";
import * as Users from "@distilled.cloud/gitlab/users";
import { ForgeProblem } from "@loft/plugin-coding/contract/Forge";
import { LISTED, upTo } from "@loft/plugin-coding/contract/adapting";
import { MYSELF, readBy } from "@loft/plugin-coding/contract/finding";
import type { HostSearch } from "@loft/plugin-coding/contract/finding";
import * as Effect from "effect/Effect";
import type * as Stream from "effect/Stream";

// GitLab takes one author, one project and one state at a time, and two labels only as both of them. So each combination
// is a request.

const KNOWN = {
  pull: ["author", "assignee", "reviewer", "label", "draft"],
  issue: ["author", "assignee", "label"],
} as const;
/** The most requests for one search. */
const MOST_REQUESTS = 12;
const AT_ONCE = 4;

const statesOf = ({ kind, state }: Pick<HostSearch, "kind" | "state">): ReadonlyArray<string> =>
  state === undefined ? ["all"] : state === "open" ? ["opened"] : kind === "pull" ? ["merged", "closed"] : ["closed"];

interface Combination {
  readonly project?: string;
  readonly state?: string;
  readonly author_username?: string;
  readonly reviewer_username?: string;
  readonly assignee_username?: string[];
  readonly labels?: string[];
}
/** Each of these with each of the values. Without any value nothing is said of it. */
const crossed = (
  all: ReadonlyArray<Combination>,
  values: ReadonlyArray<string>,
  as: (value: string) => Combination,
): ReadonlyArray<Combination> =>
  values.length === 0 ? all : all.flatMap((one) => values.map((value) => ({ ...one, ...as(value) })));

/** Whether that is all there is of each. */
const isAll = (found: ReadonlyArray<ReadonlyArray<unknown>>) => found.every((all) => all.length < LISTED);

/** What a person finds on all of a GitLab, with what it can't search by. */
export const find = Effect.fn("GitLab.find")(function* (wanted: HostSearch) {
  const { kind, text, inTitle = false, repositories, by } = wanted;
  const { of, unused } = readBy(by, KNOWN[kind]);
  const isPull = kind === "pull";
  const people = { author: of("author"), assignee: of("assignee"), reviewer: isPull ? of("reviewer") : [] };
  const me = Object.values(people).flat().includes(MYSELF) ? ((yield* Users.getUser2({})).username ?? "") : "";
  const logins = (all: ReadonlyArray<string>) => all.map((login) => (login === MYSELF ? me : login));

  let combinations = crossed([{}], repositories, (project) => ({ project }));
  combinations = crossed(combinations, statesOf(wanted), (state) => ({ state }));
  combinations = crossed(combinations, logins(people.author), (login) => ({ author_username: login }));
  combinations = crossed(combinations, logins(people.reviewer), (login) => ({ reviewer_username: login }));
  combinations = crossed(combinations, logins(people.assignee), (login) => ({ assignee_username: [login] }));
  combinations = crossed(combinations, of("label"), (label) => ({ labels: [label] }));
  if (combinations.length > MOST_REQUESTS) {
    return yield* new ForgeProblem({
      reason: { _tag: "Refused" },
      detail: "GitLab can't search for so many combinations. Choose fewer repositories, people or labels.",
    });
  }

  const common = {
    ...(text.trim() === "" ? {} : { search: text.trim(), ...(inTitle ? { in: "title" } : {}) }),
    order_by: "updated_at",
    sort: "desc",
    per_page: LISTED,
  };
  const readEach = <One, E, R>(items: (combination: Combination) => Stream.Stream<One, E, R>) =>
    Effect.forEach(combinations, (one) => upTo(items(one), LISTED), { concurrency: AT_ONCE });

  if (isPull) {
    const drafts = of("draft");
    const query = { ...common, ...(drafts.length === 1 ? { draft: drafts[0] === "draft" } : {}) };
    const found = yield* readEach(({ project, ...one }) =>
      project === undefined
        ? MergeRequests.getMergeRequests.items({ ...query, ...one, scope: "all" })
        : MergeRequests.getProjectMergeRequests.items({ ...query, ...one, id: project }),
    );
    return { found: found.flat().map((read) => ({ kind, read })), isAll: isAll(found), unused };
  }
  const found = yield* readEach(({ project, reviewer_username: _reviewer, ...one }) =>
    project === undefined
      ? Issues.getIssues.items({ ...common, ...one, scope: "all" })
      : Projects.getProjectIssues.items({ ...common, ...one, id: project }),
  );
  return { found: found.flat().map((read) => ({ kind, read })), isAll: isAll(found), unused };
});

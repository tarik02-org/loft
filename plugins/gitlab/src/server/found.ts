import * as Groups from "@distilled.cloud/gitlab/groups";
import * as Issues from "@distilled.cloud/gitlab/issues";
import * as MergeRequests from "@distilled.cloud/gitlab/merge_requests";
import * as Projects from "@distilled.cloud/gitlab/projects";
import type { Host } from "@loft/plugin-coding/contract/Adapters";
import { ForgeProblem } from "@loft/plugin-coding/contract/Forge";
import { allOf } from "@loft/plugin-coding/contract/adapting";
import * as PercentCode from "@loft/utils/PercentCode";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

// GitLab has no language to search in. What a person has filtered is in the address of its list, by names that are other
// ones than those of its API.

const LIST =
  /^\/(?:(?<dashboard>dashboard)|groups\/(?<group>.+?)\/-|(?<project>.+?)\/-)\/(?<what>issues|work_items|merge_requests)\/?$/;
/** How the list looks, and not what is in it. */
const LOOKS = new Set([
  "sort",
  "page",
  "first_page_size",
  "last_page_size",
  "page_after",
  "page_before",
  "show",
  "scope",
]);

const refused = (detail: string) => new ForgeProblem({ reason: { _tag: "Refused" }, detail });

/** The filters of an address, by their names in the API. Each that is not known is refused, as more would be found. */
const readFilters = Effect.fnUntraced(function* (params: URLSearchParams, isOfMerges: boolean) {
  const given = Map.groupBy(params, ([name]) => name.replace(/\[\]$/, ""));
  const known = new Set(LOOKS);
  const several = (name: string) => {
    known.add(name);
    return given.get(name)?.map(([, value]) => value);
  };
  const one = (name: string) => several(name)?.at(-1);
  const both = {
    // The page shows the open ones where nothing is said, and the API all.
    state: one("state") ?? "opened",
    search: one("search"),
    labels: several("label_name"),
    not_labels_: several("not[label_name]"),
    milestone: one("milestone_title"),
    not_milestone_: one("not[milestone_title]"),
    author_username: one("author_username"),
    not_author_username_: one("not[author_username]"),
    assignee_username: several("assignee_username"),
    not_assignee_username_: several("not[assignee_username]"),
    assignee_id: one("assignee_id"),
    my_reaction_emoji: one("my_reaction_emoji"),
  };
  const [confidential, draft] = [isOfMerges ? undefined : one("confidential"), isOfMerges ? one("draft") : undefined];
  const ofIssues = { confidential: confidential === undefined ? undefined : confidential === "yes" };
  const ofMerges = isOfMerges
    ? {
        reviewer_username: one("reviewer_username"),
        not_reviewer_username_: one("not[reviewer_username]"),
        reviewer_id: one("reviewer_id"),
        source_branch: one("source_branch"),
        target_branch: one("target_branch"),
        draft: draft === undefined ? undefined : draft === "yes",
      }
    : {};
  const strange = [...given.keys()].find((name) => !known.has(name));
  return strange === undefined
    ? { both, ofIssues, ofMerges }
    : yield* refused(`Loft does not know the filter \`${strange}\` of GitLab: leave it out of the address.`);
});

const ORDER = { order_by: "created_at", sort: "asc", per_page: 100 };

/** All that is in a list of GitLab, by its address with the filters. */
export const findAll = Effect.fn("GitLab.findAll")(function* ({ address }: Host, query: string) {
  const url = URL.canParse(query) ? new URL(query) : undefined;
  const path = url?.href.startsWith(`${address}/`)
    ? Option.getOrUndefined(PercentCode.decode(url.pathname))
    : undefined;
  const parts = LIST.exec(path?.slice(new URL(address).pathname.replace(/\/$/, "").length) ?? "")?.groups;
  if (url === undefined || parts === undefined) {
    return yield* refused(
      `Give the address of a list of issues or merge requests on ${address}, as it is once you have filtered it there.`,
    );
  }
  const { group, project, what } = parts;
  const isOfMerges = what === "merge_requests";
  const { both, ofIssues, ofMerges } = yield* readFilters(url.searchParams, isOfMerges);
  if (isOfMerges) {
    const wanted = { ...ORDER, ...both, ...ofMerges };
    const found = yield* allOf(
      project !== undefined
        ? MergeRequests.getProjectMergeRequests.items({ ...wanted, id: project })
        : group !== undefined
          ? MergeRequests.getGroupMergeRequests.items({ ...wanted, id: group })
          : MergeRequests.getMergeRequests.items({ ...wanted, scope: "all" }),
    );
    return found.map((read) => ({ kind: "pull" as const, read }));
  }
  const wanted = { ...ORDER, ...both, ...ofIssues };
  const found = yield* allOf(
    project !== undefined
      ? Projects.getProjectIssues.items({ ...wanted, id: project })
      : group !== undefined
        ? Groups.getGroupIssues.items({ ...wanted, id: group })
        : Issues.getIssues.items({ ...wanted, scope: "all" }),
  );
  return found.map((read) => ({ kind: "issue" as const, read }));
});

import { useGoTo } from "@loft/plugin/client/GoTo";
import { useStart } from "@loft/plugin/client/start";
import type { ReactNode } from "react";

import { useLookAtMyIssues, useMyIssues, useOverview } from "../client/coding.ts";
import { ISSUE_FACETS } from "../client/facets.ts";
import { ITEM } from "../client/tabs.ts";
import { shortNameOf } from "../contract/Forge.ts";
import type { MyIssue } from "../contract/Forge.ts";
import { mentionOf } from "../mention.ts";
import { MyList } from "./MyList.tsx";
import { lookOf } from "./presentation.tsx";

const SECTIONS = [
  { why: "assigned", title: "Assigned to you" },
  { why: "own", title: "Created by you" },
] as const satisfies ReadonlyArray<{ readonly why: MyIssue["why"]; readonly title: string }>;

const detailOf = ({ why, author, assignees = [] }: MyIssue): string | undefined =>
  why === "assigned"
    ? author?.login
    : assignees.length === 0
      ? "not assigned"
      : `assigned to ${assignees.map(({ login }) => login).join(", ")}`;

/** The open issues that a person has to do with, on all their accounts: first those that are theirs to solve. */
export function MyIssues({ title }: { readonly title: ReactNode }) {
  const { data, error } = useMyIssues();
  useLookAtMyIssues();
  const { accounts, forges, forgeOf } = useOverview();
  const goTo = useGoTo();
  const start = useStart();
  return (
    <MyList<MyIssue>
      title={title}
      data={data}
      error={error}
      needs="issues"
      host="issue tracker"
      of="issue"
      what="issues"
      areInProjects={forges.some(
        ({ kind, issuesIn }) => issuesIn === "project" && accounts.some((account) => account.kind === kind),
      )}
      sections={SECTIONS}
      facets={ISSUE_FACETS}
      rowOf={(issue) => {
        const { ref, state, status, priority } = issue;
        const account = accounts.find(({ id }) => id === ref.accountId);
        const says = [status?.name, priority].filter((part) => part !== undefined).join(" · ");
        return {
          look: lookOf(ref, state, status),
          isPressing: issue.why === "assigned",
          detail: detailOf(issue),
          standing: says === "" ? undefined : { says, tone: "plain" },
          onNewThread: () => {
            const label = `${shortNameOf(ref, forgeOf(account?.kind))} ${issue.title}`;
            start(goTo.newThread({ plugin: ITEM.plugin, ...mentionOf(ref), label }, account?.credential));
          },
        };
      }}
    />
  );
}

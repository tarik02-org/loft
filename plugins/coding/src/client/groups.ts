import { stackBlocks } from "../contract/Forge.ts";
import type { ItemRef, MyIssue, MyPull, StackPlace } from "../contract/Forge.ts";
import { isReady } from "./pullStanding.ts";

export const GROUPS = ["attention", "active", "rest"] as const;
export type Group = (typeof GROUPS)[number];

export interface Work {
  readonly isRunning: boolean;
  readonly hasOpenPull: boolean;
}

export function pullGroup(pull: Pick<MyPull, "why" | "state" | "merging" | "checked">, { isRunning }: Work): Group {
  const { why, state, merging, checked } = pull;
  const broken = why === "own" && (checked === "failing" || merging === "conflicts");
  if (why === "asked" || isReady(pull) || broken) {
    return "attention";
  }
  return state === "draft" || checked === "pending" || isRunning ? "active" : "rest";
}

const triage = /^(?:needs[ _-])?triage$/i;

export function issueGroup(issue: Pick<MyIssue, "why" | "labels" | "status" | "hasOpenPull">, work: Work): Group {
  if (
    issue.why === "assigned" ||
    triage.test(issue.status?.name ?? "") ||
    issue.labels.some(({ name }) => triage.test(name))
  ) {
    return "attention";
  }
  return work.isRunning || work.hasOpenPull || issue.hasOpenPull === true || issue.status?.stage === "doing"
    ? "active"
    : "rest";
}

interface Row {
  readonly ref: ItemRef;
  readonly address: string | undefined;
  readonly stack: StackPlace | undefined;
  readonly group: Group;
}

/** A stack belongs to the first group that needs any of its visible members. */
export function groupsOf<One extends Row>(rows: ReadonlyArray<One>) {
  const groups: Record<Group, Array<One>> = { attention: [], active: [], rest: [] };
  for (const block of stackBlocks(rows, (row) => row)) {
    const group = GROUPS.find((key) => block.some((row) => row.group === key));
    groups[group ?? "rest"].push(...block);
  }
  return groups;
}

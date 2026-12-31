import { insideOf } from "@loft/domain/projectTree";
import { RepositoryId } from "@loft/domain/Repository";
import type { CardFact, CardFactsOf, FactsAsked } from "@loft/plugin/client/CardFacts";
import { useProjects, useThreads } from "@loft/plugin/client/known";
import * as PosixPath from "@loft/utils/PosixPath";
import type { ComponentProps, ReactNode } from "react";

import type { Checked, PullState } from "../contract/Forge.ts";
import { isOver, itemKey, shortNameOf } from "../contract/Forge.ts";
import type { Glance, Link } from "../Link.ts";
import { useChanges, useCheckouts } from "./changes.ts";
import { useOverview, within } from "./coding.ts";
import type { Coding } from "./coding.ts";

// What the card of a thread or a project says of its work: `CardFacts`.

type FactsProps = ComponentProps<CardFactsOf["Facts"]>;
type End = Pick<CardFact, "end" | "tone">;

const CHECKED: Readonly<Record<Checked, End>> = {
  passing: { end: "Checks passed", tone: "good" },
  failing: { end: "Checks failed", tone: "bad" },
  pending: { end: "Checks running", tone: "warning" },
};
const ENDED: Readonly<Partial<Record<PullState, End>>> = {
  merged: { end: "Merged" },
  closed: { end: "Closed" },
};
const endOf = ({ state, status, checked, hasConflicts }: Glance): End =>
  status !== undefined
    ? { end: status.name }
    : (ENDED[state] ?? (hasConflicts ? { end: "Conflicts", tone: "bad" } : checked === null ? {} : CHECKED[checked]));

const goesOn = ({ glance }: Link): boolean => glance === null || !isOver(glance.state);
/** Those of a subagent are those of the thread that it works for. */
const linksOfThread = (links: ReadonlyArray<Link>, thread: NonNullable<FactsAsked["thread"]>): ReadonlyArray<Link> =>
  links.filter(({ threadId }) => threadId === (thread.parent?.threadId ?? thread.id));

const isBad = ({ glance }: Link): boolean => glance?.checked === "failing" || glance?.hasConflicts === true;
/** The pull requests that are left in a project and in all that is inside of it, first those that somebody has to mend. */
function useLinksOfProject({ id }: FactsAsked["project"]): ReadonlyArray<Link> {
  const { links, accounts } = useOverview();
  const projects = useProjects();
  const threads = useThreads();
  const inside = new Set([id, ...insideOf(projects, id).map((project) => project.id)]);
  const there = new Set(threads.filter(({ projectId }) => inside.has(projectId)).map((thread) => thread.id));
  const open = links.filter((link) => link.ref.kind === "pull" && there.has(link.threadId) && goesOn(link));
  // Several threads may be about one.
  const each = [
    ...new Map(
      open.map((link) => [itemKey(accounts.find((one) => one.id === link.ref.accountId)?.address, link.ref), link]),
    ).values(),
  ];
  return [...each.filter(isBad), ...each.filter((link) => !isBad(link))];
}

const MOST_LINKS = 3;

function factOf({ ref: { kind }, glance }: Link, name: string): CardFact {
  const isPull = kind === "pull";
  return {
    id: isPull ? "pull" : "issue",
    sign: isPull ? (glance?.state === "draft" ? "pullDraft" : "pull") : "issue",
    text: glance === null ? name : `${name} ${glance.title}`,
    short: name,
    ...(glance === null ? {} : endOf(glance)),
  };
}

/** The pull requests and issues that a thread is about, those that are open first, or those that are left in a project. */
function LinkFacts({ project, thread, children }: FactsProps): ReactNode {
  const { links, accounts, forgeOf } = useOverview();
  const left = useLinksOfProject(project);
  const all = thread === undefined ? left : linksOfThread(links, thread);
  const nameOf = ({ ref }: Link) => shortNameOf(ref, forgeOf(accounts.find(({ id }) => id === ref.accountId)?.kind));
  return children(
    [...all.filter(goesOn), ...all.filter((link) => !goesOn(link))]
      .slice(0, MOST_LINKS)
      .map((link) => factOf(link, nameOf(link))),
  );
}

const NO_CHECKOUT = RepositoryId.make("");
/** Slowly: a card is there for a moment. */
const ASK_AGAIN_MILLISECONDS = 20_000;

/** What is not committed where it works: in the first checkout that can be asked now. */
function ChangeFacts({ project, awake, children }: FactsProps): ReactNode {
  const checkouts = useCheckouts(project.id);
  const there = (checkouts.data ?? []).filter(({ environmentId }) => awake.includes(environmentId));
  const [first] = there;
  const changes = useChanges(
    first?.id ?? NO_CHECKOUT,
    { since: "commit", counted: "all" },
    first !== undefined,
    ASK_AGAIN_MILLISECONDS,
  );
  if (checkouts.isPending || (first !== undefined && changes.isPending)) {
    return children(undefined);
  }
  if (first === undefined || changes.data === undefined) {
    return children([]);
  }
  const { branch, files, isCut } = changes.data;
  const sum = (side: "added" | "removed") => files.reduce((total, file) => total + (file[side] ?? 0), 0);
  const lines = { added: sum("added"), removed: sum("removed") };
  const count = `${files.length}${isCut ? "+" : ""} ${files.length === 1 ? "file" : "files"}`;
  const where = PosixPath.name(first.path);
  return children([
    ...(branch === null
      ? []
      : [
          {
            id: "branch",
            sign: "branch",
            text: branch,
            end: there.length === 1 ? where : `${where} and ${there.length - 1} more`,
            short: branch,
          } satisfies CardFact,
        ]),
    ...(files.length === 0
      ? []
      : [
          {
            id: "changes",
            sign: "changes",
            text: `${count} changed`,
            short: count,
            // Of a new file nobody has counted any.
            ...(lines.added + lines.removed === 0 ? {} : { lines }),
          } satisfies CardFact,
        ]),
  ]);
}

/** Each by itself: links are known at once, and git is asked in the environment. */
export const makeFacts = (coding: Coding): ReadonlyArray<CardFactsOf> => {
  const inCoding = within(coding);
  return [
    { ids: ["branch", "changes"], order: 300, Facts: (props) => inCoding(<ChangeFacts {...props} />) },
    { ids: ["pull"], order: 400, Facts: (props) => inCoding(<LinkFacts {...props} />) },
  ];
};

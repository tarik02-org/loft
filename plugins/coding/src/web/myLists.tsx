import { onlyIn } from "@loft/domain/Zones";
import type { Thread } from "@loft/domain/Thread";
import { useGoTo } from "@loft/plugin/client/GoTo";
import { useBringThreads, useProjects, useThreads } from "@loft/plugin/client/known";
import { useStart } from "@loft/plugin/client/start";
import { useView } from "@loft/plugin/client/view";
import { useIsUsableHere } from "@loft/plugin/kit/usableHere";
import { Tip } from "@loft/ui/Tip";
import { Button } from "@loft/ui/button";
import { useNow } from "@loft/ui/useNow";
import { cn } from "@loft/ui/utils";
import * as Elapsed from "@loft/utils/Elapsed";
import { useTabs } from "@loft/plugin/client/Tabs";
import { OPENS } from "@loft/ui/opens";
import { SelectSeveral } from "@loft/ui/select";
import { STEP } from "@loft/ui/stepAlong";
import { MessagesSquareIcon, SquarePenIcon } from "lucide-react";

import type { ComponentProps } from "react";

import { SETTINGS, useForgeOf, useOverview } from "../client/coding.ts";
import { MyFilter, NO_FILTER } from "../client/myFilter.ts";
import { ITEM } from "../client/tabs.ts";
import { accountName, isOver, itemKey, nameOf } from "../contract/Forge.ts";
import type { Account, ItemRef, StackPlace } from "../contract/Forge.ts";
import { LISTED } from "../contract/listed.ts";
import { StackMark } from "./StackRows.tsx";
import { Nothing } from "./listParts.tsx";
import { StateIcon } from "./presentation.tsx";

// What the lists over all accounts have in common.

interface OfAccount {
  readonly account: Account;
  readonly isCut: boolean;
  readonly isPartial: boolean;
  readonly problem: string | null;
}

const hostOf = (address: string): string => new URL(address).host;

/** Which of them somebody wants to see: of some accounts, of some repositories. It is kept, as other views are. */
export function useMyFilter<One extends OfAccount>(all: ReadonlyArray<One>) {
  const [filter, setFilter] = useView("filter", MyFilter, NO_FILTER);
  // One that was removed, or is of another zone, must not hide the rest.
  const account = filter.account.filter((id) => all.some((one) => one.account.id === id));
  const addressOf = ({ accountId }: ItemRef) => all.find((one) => one.account.id === accountId)?.account.address ?? "";
  const keyOf = (ref: ItemRef) => `${addressOf(ref)} ${ref.repository.toLowerCase()}`;
  return {
    account,
    repository: filter.repository,
    words: filter.words,
    more: filter.more,
    order: filter.order,
    isAny:
      account.length === 0 && filter.repository.length === 0 && filter.words.trim() === "" && filter.more.length === 0,
    change: (next: Partial<MyFilter>) => {
      setFilter({ ...filter, account, ...next });
    },
    ofAccount: all.filter((one) => account.length === 0 || account.includes(one.account.id)),
    isWanted: ({ ref }: { readonly ref: ItemRef }) =>
      filter.repository.length === 0 || filter.repository.includes(keyOf(ref)),
    keyOf,
  };
}

interface RepositoryFilterProps {
  readonly filter: ReturnType<typeof useMyFilter>;
  /** Whether some are in projects, as those of a tracker. */
  readonly areInProjects?: boolean | undefined;
  /** What there is on the chosen accounts. */
  readonly items: ReadonlyArray<{ readonly ref: ItemRef }>;
}

/** Nothing where there is nothing to choose between. */
export function RepositoryFilter({ filter, items, areInProjects = false }: RepositoryFilterProps) {
  const { repository, change, keyOf } = filter;
  const repositories = new Map(items.map(({ ref }) => [keyOf(ref), ref.repository]));
  // What was chosen stays, also once nothing is open there any more.
  for (const one of repository) {
    if (!repositories.has(one)) {
      repositories.set(one, one.slice(one.indexOf(" ") + 1));
    }
  }
  const options = [...repositories].toSorted(([, one], [, other]) => one.localeCompare(other));
  const byHost = [...Map.groupBy(options, ([key]) => hostOf(key.slice(0, key.indexOf(" "))))];
  const many = areInProjects ? "repositories and projects" : "repositories";
  return (
    (repositories.size > 1 || repository.length > 0) && (
      <SelectSeveral
        aria-label="Repository"
        className="max-w-72 max-sm:flex-1"
        none={`All ${many}`}
        countOf={(count) => `${count} ${many}`}
        value={repository}
        options={byHost.length > 1 ? byHost.map(([heading, own]) => ({ heading, options: own })) : options}
        onChange={(next) => {
          change({ repository: next });
        }}
      />
    )
  );
}

/** Of each of these lists. */
export const PAGE = "mx-auto w-full max-w-4xl px-2 text-sm md:px-4 md:pt-3";

/** What the lists do not have, account by account. */
export const MissingOf = ({ all }: { readonly all: ReadonlyArray<OfAccount> }) =>
  all.map(({ account, isCut, isPartial, problem }) => (
    <div key={account.id} className="space-y-1 px-2 pt-3 text-sm wrap-anywhere empty:hidden">
      {problem !== null && (
        <p className="line-clamp-2 text-error-foreground">
          {accountName(account)}: {problem}
        </p>
      )}
      {isPartial && (
        <p className="text-muted-foreground">
          {accountName(account)}: some may be missing, as the host didn't search everything.
        </p>
      )}
      {isCut && (
        <p className="text-muted-foreground">
          {accountName(account)}: only the {LISTED} that changed last for each reason are shown.
        </p>
      )}
    </div>
  ));

export function NoAccount({ says }: { readonly says: string }) {
  const goTo = useGoTo();
  const start = useStart();
  return (
    <Nothing>
      {says}
      <Button
        variant="outline"
        onClick={() => {
          start(goTo.settings(SETTINGS));
        }}
      >
        Add account
      </Button>
    </Nothing>
  );
}

/** The threads that are about these, by what they are about: those that are open first, and the last changed. */
export function useThreadsOn(refs: ReadonlyArray<ItemRef>) {
  const { accounts, links } = useOverview();
  const projects = useProjects();
  const threads = useThreads();
  const isUsableHere = useIsUsableHere();
  const addresses = new Map(accounts.map(({ id, address }) => [id, address]));
  const keyOf = (ref: ItemRef) => itemKey(addresses.get(ref.accountId), ref);
  const wanted = new Set(refs.map(keyOf));
  const byKey = Map.groupBy(
    links.filter(({ ref }) => wanted.has(keyOf(ref))),
    ({ ref }) => keyOf(ref),
  );
  useBringThreads([...byKey.values()].flat().map(({ threadId }) => threadId));
  const zones = new Map(projects.map(({ id, zoneId }) => [id, zoneId]));
  const withPull = new Set(
    links
      .filter(({ ref, glance }) => ref.kind === "pull" && glance !== null && !isOver(glance.state))
      .map(({ threadId }) => threadId),
  );
  const byId = new Map(threads.map((thread) => [thread.id, thread]));
  return (ref: ItemRef) => {
    const its = byKey.get(keyOf(ref)) ?? [];
    const visible = its
      .flatMap(({ threadId }) => byId.get(threadId) ?? [])
      .filter(({ projectId }) => {
        const zoneId = zones.get(projectId);
        return zoneId !== undefined && isUsableHere(onlyIn(zoneId));
      })
      .toSorted(
        (one, other) =>
          Number(one.closedAt !== null) - Number(other.closedAt !== null) || other.updatedAt - one.updatedAt,
      );
    return {
      /** As a thread knows it, so that it is not opened a second time with another account. */
      knownAs: its[0]?.ref ?? ref,
      threads: visible,
      stack: its.find(({ glance }) => glance?.stack !== undefined)?.glance?.stack,
      isRunning: visible.some(({ state }) => state === "running"),
      hasOpenPull: visible.some(({ id }) => withPull.has(id)),
    };
  };
}

const TONES = {
  bad: "text-destructive-foreground",
  open: "text-warning-foreground",
  good: "text-success-foreground",
  plain: "",
} as const;

export interface MyRowProps extends Pick<ReturnType<ReturnType<typeof useThreadsOn>>, "knownAs" | "threads"> {
  readonly stack?: StackPlace | undefined;
  /** As the list has it. */
  readonly of: ItemRef;
  readonly look: ComponentProps<typeof StateIcon>["look"];
  readonly title: string;
  /** Whether it waits for the person. */
  readonly isPressing: boolean;
  /** What tells it from others beside its name, such as its branch. */
  readonly detail?: string | undefined;
  readonly standing?: { readonly says: string; readonly tone: keyof typeof TONES } | undefined;
  readonly updatedAt: number;
  /** Whether some row of the list has a thread: then all leave room for one, or what is before it would not be in line. */
  readonly hasRoom: boolean;
  /** Begins a thread about it. */
  readonly onNewThread?: (() => void) | undefined;
}

/** Something in one of these lists, with the thread that works on it. */
export function MyRow({
  of,
  look,
  title,
  isPressing,
  detail,
  standing,
  stack,
  updatedAt,
  hasRoom,
  onNewThread,
  knownAs,
  threads,
}: MyRowProps) {
  const tabs = useTabs();
  const start = useStart();
  const { forge } = useForgeOf(of);
  const now = useNow();
  return (
    <div
      {...STEP}
      data-anchor={`${of.repository} ${of.number}`}
      className="flex items-center rounded-(--control-radius) md:hover:bg-accent/60"
    >
      <button
        {...OPENS}
        type="button"
        className="flex min-h-14 min-w-0 flex-1 cursor-pointer gap-2.5 rounded-(--control-radius) px-2 py-2 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:bg-accent md:min-h-12 md:py-1.5"
        onClick={() => {
          start(tabs.open(ITEM.at(knownAs)));
        }}
      >
        <span className="flex h-6 w-4.5 shrink-0 items-center justify-center md:h-5">
          <StateIcon look={look} className="size-4.5 md:size-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2 leading-6 max-md:text-base md:leading-5">
            <span
              className={cn("min-w-0 flex-1 truncate", isPressing ? "font-medium" : "max-md:text-muted-foreground")}
            >
              {title}
            </span>
            <span className="shrink-0 text-faint-foreground tabular-nums max-md:text-sm md:text-xs">
              {Elapsed.since(updatedAt, now)}
            </span>
          </span>
          <span className="flex items-center gap-2 text-faint-foreground max-md:text-sm md:text-xs">
            <span className="min-w-0 flex-1 truncate">
              {[nameOf(of, forge), detail].filter((part) => part !== undefined).join(" · ")}
            </span>
            {stack !== undefined && <StackMark {...stack} />}
            {standing !== undefined && <span className={cn("shrink-0", TONES[standing.tone])}>{standing.says}</span>}
          </span>
        </span>
      </button>
      {hasRoom && (
        <div className="flex shrink-0 gap-1 md:w-60 md:px-2">
          <ThreadButton threads={threads} />
          {onNewThread !== undefined && (
            <NewThreadButton title={title} isBeside={threads.length > 0} onClick={onNewThread} />
          )}
        </div>
      )}
    </div>
  );
}

const BUTTON =
  "flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-border/60 px-2 text-xs text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-md:size-11 max-md:justify-center max-md:border-0 max-md:p-0";

interface NewThreadButtonProps {
  readonly title: string;
  /** Whether one that works on it is there already. A phone has room for that alone, and this in the menu of the issue. */
  readonly isBeside: boolean;
  readonly onClick: () => void;
}

const NewThreadButton = ({ title, isBeside, onClick }: NewThreadButtonProps) => (
  <Tip says={isBeside ? "New thread" : undefined}>
    <button
      type="button"
      aria-label={`New thread: ${title}`}
      className={cn(BUTTON, "shrink-0", isBeside && "max-md:hidden")}
      onClick={onClick}
    >
      <SquarePenIcon aria-hidden className="size-3.5 shrink-0 max-md:size-5" />
      {!isBeside && <span className="max-md:hidden">New thread</span>}
    </button>
  </Tip>
);

/** Leads to the thread that works on something. */
function ThreadButton({ threads: [thread, ...others] }: { readonly threads: ReadonlyArray<Thread> }) {
  const goTo = useGoTo();
  const start = useStart();
  return (
    thread !== undefined && (
      <Tip says={[thread, ...others].map(({ title }) => title).join("\n")}>
        <button
          {...OPENS}
          type="button"
          aria-label={`Thread: ${thread.title}`}
          className={cn(BUTTON, "max-w-full min-w-0")}
          onClick={() => {
            start(goTo.thread(thread.id));
          }}
        >
          <MessagesSquareIcon aria-hidden className="size-3.5 shrink-0 max-md:size-5" />
          <span className="truncate max-md:hidden">{thread.title}</span>
          {others.length > 0 && <span className="shrink-0 max-md:hidden">+{others.length}</span>}
        </button>
      </Tip>
    )
  );
}

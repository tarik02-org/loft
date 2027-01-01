import type { ProjectId } from "@loft/domain/Project";
import type { TabAddress } from "@loft/plugin/client/Tab";
import { useViewRef } from "@loft/plugin/client/view";
import { useStart } from "@loft/plugin/client/start";
import { useTabs } from "@loft/plugin/client/Tabs";
import { carry } from "@loft/plugin/kit/carried";
import { AnchoredScroll } from "@loft/ui/AnchoredScroll";
import { Tip } from "@loft/ui/Tip";
import { Anchor } from "@loft/ui/anchor";
import { useCarriedRow } from "@loft/ui/dragging";
import { OPENS } from "@loft/ui/opens";
import { Said } from "@loft/ui/parts";
import { useEffect } from "react";

import { useProjectItems } from "../client/coding.ts";
import { ITEM } from "../client/tabs.ts";
import { inStacks, isPull, shortNameOf } from "../contract/Forge.ts";
import type { Forge, IssueItem, ItemRef, Person, PullItem } from "../contract/Forge.ts";
import { mentionOf } from "../mention.ts";
import { Unread } from "./listParts.tsx";
import { StackMark } from "./StackRows.tsx";
import { Ago, Avatar, LabelChip, StateIcon, lookOf } from "./presentation.tsx";

const NOBODY: ReadonlyArray<Person> = [];

export interface ItemsListProps {
  readonly items: ReadonlyArray<PullItem | IssueItem> | undefined;
  readonly error: Error | null;
  readonly projectId: ProjectId;
  readonly open: (ref: ItemRef) => TabAddress;
  /** The account may not see it any more, and another one be there. */
  readonly onRefused?: () => unknown;
}

export function Items({ items, error, projectId, open, onRefused }: ItemsListProps) {
  const kept = useViewRef("scroll", Anchor);
  const { forgeOf, linkedAs } = useProjectItems(projectId);
  useEffect(() => {
    if (error !== null) {
      onRefused?.();
    }
  }, [error, onRefused]);
  if (items === undefined) {
    return <Unread error={error} />;
  }
  return items.length === 0 ? (
    <Said>No results</Said>
  ) : (
    <AnchoredScroll kept={kept} className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain p-1">
      <ul>
        {inStacks(items, (item) => (isPull(item) ? item : { ref: item.ref })).map((item) => {
          const id = `${item.ref.repository} ${item.ref.number}`;
          // What a thread is about already is taken as it knows it, and not a second time with another account.
          const known = linkedAs(item.ref);
          return (
            <li key={id} data-anchor={id}>
              <ItemRow item={item} knownAs={known} forge={forgeOf(item.ref)} address={open(known)} />
            </li>
          );
        })}
      </ul>
    </AnchoredScroll>
  );
}

/** The first few of those that something is for. */
const Assignees = ({ people }: { readonly people: ReadonlyArray<Person> }) => (
  <span className="flex items-center -space-x-1">
    {people.slice(0, 3).map((person) => (
      <Tip key={person.login} says={`Assigned to ${person.login}`}>
        <span>
          <Avatar person={person} className="size-3.5 ring-1 ring-background" />
        </span>
      </Tip>
    ))}
  </span>
);

interface ItemRowProps {
  readonly item: PullItem | IssueItem;
  /** What a message gets of it. */
  readonly knownAs: ItemRef;
  readonly forge: Forge | undefined;
  /** What a press opens. */
  readonly address: TabAddress;
}

function ItemRow({ item, knownAs, forge, address }: ItemRowProps) {
  const tabs = useTabs();
  const start = useStart();
  const { ref, url, title, author, updatedAt, labels, state } = item;
  const { status, priority, assignees = NOBODY } = isPull(item) ? {} : item;
  const name = shortNameOf(ref, forge);
  const carried = useCarriedRow((transfer) => {
    const mention = { plugin: ITEM.plugin, ...mentionOf(knownAs), label: `${name} ${title}` };
    carry(transfer, [{ mention, path: url }]);
  });
  return (
    <button
      {...OPENS}
      {...carried}
      type="button"
      className="flex w-full cursor-pointer items-start gap-2.5 rounded-md px-3 py-2 text-left outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      onClick={() => {
        start(tabs.open(address));
      }}
    >
      <StateIcon look={lookOf(ref, state, status)} className="mt-0.5" />
      <span className="min-w-0 flex-1 space-y-0.5">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{name}</span>
          <span className="min-w-0 truncate text-sm">{title}</span>
          <span className="flex min-w-0 shrink items-center gap-1 overflow-hidden">
            {labels.slice(0, 3).map((label) => (
              <LabelChip key={label.name} label={label} />
            ))}
          </span>
        </span>
        <span className="flex min-w-0 items-center gap-1.5 text-2xs text-muted-foreground">
          <Avatar person={author} className="size-3.5" />
          <span className="shrink-0">{author?.login ?? "ghost"}</span>
          {isPull(item) && (
            <span className="min-w-0 truncate font-mono">
              {item.head} → {item.base}
            </span>
          )}
          {isPull(item) && item.stack !== undefined && <StackMark {...item.stack} />}
          {status !== undefined && (
            <span className="min-w-0 truncate">
              {status.name}
              {priority !== undefined && ` · ${priority}`}
            </span>
          )}
          <span className="ml-auto flex shrink-0 items-center gap-1.5">
            {assignees.length > 0 && <Assignees people={assignees} />}
            <Ago at={updatedAt} />
          </span>
        </span>
      </span>
    </button>
  );
}

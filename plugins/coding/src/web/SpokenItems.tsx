import type { Thread } from "@loft/domain/Thread";
import type { TabAddress } from "@loft/plugin/client/Tab";
import { carrying } from "@loft/plugin/kit/carried";
import { useThreads } from "@loft/plugin/client/known";
import { useStart } from "@loft/plugin/client/start";
import { useTabs } from "@loft/plugin/client/Tabs";
import { Tip } from "@loft/ui/Tip";
import { useCarriedRow } from "@loft/ui/dragging";
import { useFirstFocus } from "@loft/ui/firstFocus";
import { GlanceRow } from "@loft/ui/glance";
import { OPENS } from "@loft/ui/opens";
import { Popover, PopoverPopup, PopoverTrigger } from "@loft/ui/popover";
import { MessageSquareQuoteIcon } from "lucide-react";
import { useState } from "react";

import type { Link } from "../Link.ts";
import { useForgeOf, useItem, useOverview, useSpoken } from "../client/coding.ts";
import { itemKey, nameOf, shortNameOf } from "../contract/Forge.ts";
import type { ItemRef } from "../contract/Forge.ts";
import { StateIcon, lookOf } from "./presentation.tsx";
import { useItemMention } from "./useItemLabel.tsx";

interface SpokenItemsProps {
  readonly thread: Thread;
  /** What the thread is about, which has its own place. */
  readonly links: ReadonlyArray<Link>;
  readonly open: (ref: ItemRef) => TabAddress;
}

const MOST = 30;

/** Pull requests and issues that a thread or its subagents spoke of, besides those that it is about. */
export function SpokenItems({ thread, links, open }: SpokenItemsProps) {
  const threads = useThreads();
  const { accounts } = useOverview();
  const spoken = useSpoken(thread.projectId);
  const [isOpen, setIsOpen] = useState(false);
  const firstFocus = useFirstFocus();
  const family = new Set([
    thread.id,
    ...threads.filter(({ parent }) => parent?.threadId === thread.id).map(({ id }) => id),
  ]);
  const keyOf = (ref: ItemRef) => itemKey(accounts.find(({ id }) => id === ref.accountId)?.address, ref);
  const linked = new Set(links.map(({ ref }) => keyOf(ref)));
  const others = new Map(
    spoken.flatMap(({ threadId, ref }) => {
      const key = keyOf(ref);
      return family.has(threadId) && !linked.has(key) ? [[key, ref] as const] : [];
    }),
  );
  if (others.size === 0) {
    return null;
  }
  const label = links.length === 0 ? "Mentioned" : "Also mentioned";
  return (
    <Popover open={isOpen} onOpenChange={setIsOpen}>
      <PopoverTrigger render={<GlanceRow icon={<MessageSquareQuoteIcon aria-hidden />} detail={others.size} />}>
        {label}
      </PopoverTrigger>
      <PopoverPopup {...firstFocus} side="left" align="start" width="md" padding="compact">
        <p className="mb-1 text-xs font-medium text-muted-foreground">Mentioned here</p>
        <ul className="-mx-2 grid max-h-72 grid-cols-[minmax(0,1fr)] gap-0.5 overflow-y-auto">
          {[...others].slice(0, MOST).map(([key, ref]) => (
            <li key={key}>
              <SpokenRow
                of={ref}
                open={open}
                onOpened={() => {
                  setIsOpen(false);
                }}
              />
            </li>
          ))}
        </ul>
      </PopoverPopup>
    </Popover>
  );
}

function SpokenRow({
  of,
  open,
  onOpened,
}: {
  readonly of: ItemRef;
  readonly open: SpokenItemsProps["open"];
  readonly onOpened: () => void;
}) {
  const tabs = useTabs();
  const start = useStart();
  const { forge } = useForgeOf(of);
  // Only while the list is open, as each is asked of its host.
  const { item, status } = useItem(of, true);
  const carried = useCarriedRow(carrying(useItemMention(of)));
  return (
    <Tip says={nameOf(of, forge)} isBesideList side="right">
      <button
        {...OPENS}
        {...carried}
        type="button"
        className="flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-left text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        onClick={() => {
          start(tabs.open(open(of)));
          onOpened();
        }}
      >
        <StateIcon look={lookOf(of, item?.state ?? "open", status)} className="size-3.5" />
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{shortNameOf(of, forge)}</span>
        <span className="min-w-0 flex-1 truncate">{item?.title ?? of.repository}</span>
      </button>
    </Tip>
  );
}

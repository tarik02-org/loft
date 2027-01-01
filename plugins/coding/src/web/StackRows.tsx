import { useStart } from "@loft/plugin/client/start";
import { useTabs } from "@loft/plugin/client/Tabs";
import { Button } from "@loft/ui/button";
import { OPENS } from "@loft/ui/opens";
import { cn } from "@loft/ui/utils";
import { GitMergeIcon, SquareStackIcon } from "lucide-react";
import { useState } from "react";

import { useForgeOf } from "../client/coding.ts";
import { QUEUED } from "../client/merging.ts";
import { ITEM } from "../client/tabs.ts";
import { isOver, shortNameOf, stackMergeTarget } from "../contract/Forge.ts";
import type { ItemRef, Stack, StackPlace } from "../contract/Forge.ts";
import { StackMergeSheet } from "./MergeSheet.tsx";
import { CHECKED_LOOKS, OF_FINGERS, StateIcon, lookOf } from "./presentation.tsx";

/** Which one it is of a stack. */
export const StackMark = ({ position, size }: Pick<StackPlace, "position" | "size">) => (
  <span
    role="img"
    aria-label={`${position} of ${size} in a stack`}
    className="flex shrink-0 items-center gap-1 text-muted-foreground tabular-nums"
  >
    <SquareStackIcon className="size-3" />
    {position}/{size}
  </span>
);

interface StackRowsProps {
  /** The one that is shown. */
  readonly of: ItemRef;
  readonly stack: Stack;
  /** Whether the account may merge pull requests in this repository. */
  readonly mayMerge?: boolean | undefined;
}

/** The pull requests that it stands on and that stand on it, from the lowest up, as they are merged. */
export function StackRows({ of, stack, mayMerge = false }: StackRowsProps) {
  const { position, size, base, layers } = stack;
  const tabs = useTabs();
  const start = useStart();
  const { forge } = useForgeOf(of);
  const [isMergeOpen, setIsMergeOpen] = useState(false);
  const [queuedTarget, setQueuedTarget] = useState<number>();

  const target = stackMergeTarget(stack);
  const canMergeStack = mayMerge && target !== undefined;
  const isQueued = target !== undefined && queuedTarget === target.top.number;

  return (
    <section aria-label="Stack" data-anchor="stack" className="rounded-lg border border-border/60 text-xs">
      <div className="flex items-center justify-between gap-2 px-3 pt-2 pb-1">
        <h3 className="flex min-w-0 items-center gap-1.5 text-muted-foreground max-md:text-sm">
          <SquareStackIcon aria-hidden className="size-3.5 shrink-0" />
          <span className="shrink-0 font-medium text-foreground tabular-nums">
            {position} of {size}
          </span>
          <span className="min-w-0 truncate">into {base}</span>
        </h3>
        {canMergeStack && (
          <Button
            size="xs"
            variant="outline"
            className="shrink-0"
            onClick={() => {
              setIsMergeOpen(true);
            }}
          >
            <GitMergeIcon />
            {isQueued ? QUEUED : `Merge stack (${target.count})…`}
          </Button>
        )}
      </div>
      <ol className="max-h-56 overflow-y-auto px-1 pb-1">
        {layers.map(({ number, title, state, checked }) => {
          const ref = { ...of, number };
          const isThis = number === of.number;
          const checks = checked === null || isOver(state) ? undefined : CHECKED_LOOKS[checked];

          return (
            <li key={number}>
              <button
                {...OPENS}
                type="button"
                aria-current={isThis}
                disabled={isThis}
                className={cn(
                  "flex h-7 w-full min-w-0 items-center gap-2 rounded-md px-2 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                  isThis ? "bg-accent/60 font-medium" : "cursor-pointer hover:bg-accent/60",
                  OF_FINGERS,
                )}
                onClick={() => {
                  start(tabs.open(ITEM.at(ref)));
                }}
              >
                <StateIcon look={lookOf(ref, state)} />
                <span className="shrink-0 text-muted-foreground tabular-nums">{shortNameOf(ref, forge)}</span>
                <span className="min-w-0 flex-1 truncate">{title}</span>
                {checks !== undefined && (
                  <checks.icon aria-label={checks.label} className={cn("size-3.5 shrink-0", checks.tone)} />
                )}
              </button>
            </li>
          );
        })}
      </ol>
      {canMergeStack && (
        <StackMergeSheet
          from={of}
          target={{ ...of, number: target.top.number }}
          base={base}
          count={target.count}
          open={isMergeOpen}
          onMerged={(outcome) => {
            if (outcome === "queued") {
              setQueuedTarget(target.top.number);
            }
          }}
          onOpenChange={setIsMergeOpen}
        />
      )}
    </section>
  );
}

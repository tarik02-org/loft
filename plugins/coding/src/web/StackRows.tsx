import { useStart } from "@loft/plugin/client/start";
import { useTabs } from "@loft/plugin/client/Tabs";
import { OPENS } from "@loft/ui/opens";
import { cn } from "@loft/ui/utils";
import { SquareStackIcon } from "lucide-react";

import { useForgeOf } from "../client/coding.ts";
import { ITEM } from "../client/tabs.ts";
import { isOver, shortNameOf } from "../contract/Forge.ts";
import type { ItemRef, Stack, StackPlace } from "../contract/Forge.ts";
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
}

/** The pull requests that it stands on and that stand on it, from the lowest up, as they are merged. */
export function StackRows({ of, stack: { position, size, base, layers } }: StackRowsProps) {
  const tabs = useTabs();
  const start = useStart();
  const { forge } = useForgeOf(of);
  return (
    <section aria-label="Stack" data-anchor="stack" className="rounded-lg border border-border/60 text-xs">
      <h3 className="flex items-center gap-1.5 px-3 pt-2 pb-1 text-muted-foreground max-md:text-sm">
        <SquareStackIcon aria-hidden className="size-3.5 shrink-0" />
        <span className="shrink-0 font-medium text-foreground tabular-nums">
          {position} of {size}
        </span>
        <span className="min-w-0 truncate">into {base}</span>
      </h3>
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
    </section>
  );
}

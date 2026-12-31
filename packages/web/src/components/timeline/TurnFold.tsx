import { Fragment, useContext } from "react";
import type { ReactNode } from "react";

import { FoldChevron } from "@loft/ui/FoldChevron";
import { KEEPS_PLACE } from "@loft/ui/foldStill";
import { ElapsedTime, RowTimestamp } from "@loft/ui/parts";
import { cn } from "@loft/ui/utils";
import * as Elapsed from "@loft/utils/Elapsed";
import * as Plural from "@loft/utils/Plural";
import { TimelineContext } from "#/components/timeline/context.ts";
import type { RowOf, WorkUnder } from "@loft/client/timeline/row";
import { tookOf } from "@loft/client/timeline/rowWords";

interface TurnHeaderProps {
  /** The name of what it unfolds; nothing where all of the turn is in sight. */
  readonly folds: string | undefined;
  readonly expanded: boolean;
  readonly isBelow: boolean;
  readonly children: ReactNode;
  readonly trailing?: ReactNode;
}

const LABEL =
  "flex min-w-0 items-center gap-1 rounded-md px-1 text-start text-sm leading-relaxed text-muted-foreground tabular-nums select-none";

/** Over a turn or under it, for all of it. */
function TurnHeader({ folds, expanded, isBelow, children, trailing }: TurnHeaderProps) {
  const { toggle } = useContext(TimelineContext).open;
  return (
    <div
      className={cn(
        "group/timeline-row border-border/60 pe-0.5",
        isBelow ? "border-t pt-2 pb-1" : "border-b pt-1 pb-2",
      )}
    >
      <div className="relative flex items-center gap-1">
        {folds === undefined ? (
          <div className={LABEL}>{children}</div>
        ) : (
          <button
            type="button"
            {...(isBelow ? { [KEEPS_PLACE]: "" } : {})}
            aria-expanded={expanded}
            className={cn(
              LABEL,
              "cursor-pointer transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:outline-none focus-visible:ring-inset",
            )}
            onClick={() => {
              toggle(folds);
            }}
          >
            {children}
            <FoldChevron isOpen={expanded} className="size-3.5 shrink-0" />
          </button>
        )}
        {trailing}
      </div>
    </div>
  );
}

/** `26s · 14 steps`, in the row under an answer whose turn has no line. It is always in sight, unlike the rest there. */
export function WorkBelow({ work }: { readonly work: WorkUnder }) {
  const { toggle } = useContext(TimelineContext).open;
  const { toggles, expanded } = work;
  const parts = tookOf(work);
  // Where not even a line of its own has room for it, it ends between two of these, and not within one.
  const says = parts.map((part, index) => (
    <Fragment key={part}>
      <span className="inline-block">
        {part}
        {index < parts.length - 1 && " ·"}
      </span>{" "}
    </Fragment>
  ));
  return toggles === undefined ? (
    <span className="text-muted-foreground">{says}</span>
  ) : (
    <button
      type="button"
      {...{ [KEEPS_PLACE]: "" }}
      aria-expanded={expanded}
      className="relative -mx-1 flex cursor-pointer items-center gap-1 rounded-md px-1 text-start text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:outline-none pointer-coarse:after:absolute pointer-coarse:after:-inset-3"
      onClick={() => {
        toggle(toggles);
      }}
    >
      <span>{says.length === 0 ? "Work" : says}</span>
      <FoldChevron isOpen={expanded} className="size-3 shrink-0" />
    </button>
  );
}

/** A finished turn's work, folded over its answer. */
export const TurnFold = ({ row }: { readonly row: RowOf<"turn-fold"> }) => (
  <TurnHeader
    folds={row.holds.length === 0 ? undefined : row.toggles}
    expanded={row.expanded}
    isBelow={row.place === "below"}
    trailing={<RowTimestamp at={row.at} className="ms-auto" />}
  >
    <span>
      {row.label}
      {!row.expanded && row.activeAgents > 0 && (
        <>
          {" · "}
          <span className="whitespace-nowrap">{Plural.count(row.activeAgents, "active agent")}</span>
        </>
      )}
    </span>
  </TurnHeader>
);

/** `Working for 12s`, over what the agent does now. */
export const Working = ({ row }: { readonly row: RowOf<"working"> }) => (
  <TurnHeader
    folds={row.holds.length === 0 ? undefined : row.toggles}
    expanded={row.expanded}
    isBelow={row.place === "below"}
  >
    <span data-now="" className="whitespace-nowrap">
      Working for <ElapsedTime since={row.since} format={Elapsed.bySecond} />
    </span>
  </TurnHeader>
);

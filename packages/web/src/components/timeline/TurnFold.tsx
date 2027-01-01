import { EyeIcon, EyeOffIcon } from "lucide-react";
import { Fragment, useContext } from "react";
import type { ReactNode } from "react";

import { FoldChevron } from "@loft/ui/FoldChevron";
import { KEEPS_PLACE } from "@loft/ui/foldStill";
import { ElapsedTime, RowTimestamp } from "@loft/ui/parts";
import { cn } from "@loft/ui/utils";
import * as Elapsed from "@loft/utils/Elapsed";
import * as Plural from "@loft/utils/Plural";
import { TimelineContext } from "#/components/timeline/context.ts";
import { NAMED } from "#/components/view/aim.ts";
import { MARKED, useMark, useViewHere } from "#/components/view/viewHere.ts";
import type { Rest, RowOf, WorkUnder } from "@loft/client/timeline/row";
import { tookOf } from "@loft/client/timeline/rowWords";

interface TurnHeaderProps {
  /** The names of what it unfolds; none where all of the turn is in sight. */
  readonly folds: ReadonlyArray<string>;
  readonly rest: Rest | undefined;
  readonly expanded: boolean;
  readonly isBelow: boolean;
  readonly children: ReactNode;
  readonly trailing?: ReactNode;
}

const LABEL =
  "flex min-w-0 items-center gap-1 rounded-md px-1 text-start text-sm leading-relaxed text-muted-foreground tabular-nums select-none";

/** How much of an open turn the person does not want to see. It shows that, and hides it again. */
function RestButton({
  rest: { toggles, expanded, holds },
  className,
}: {
  readonly rest: Rest;
  readonly className?: string;
}) {
  const { toggle } = useContext(TimelineContext).open;
  const glides = useViewHere((here) => here.glides);
  const mark = useMark((ids) => !expanded && holds.some((id) => ids.has(id)));
  const change = () => {
    toggle(toggles);
  };
  const Icon = expanded ? EyeIcon : EyeOffIcon;
  return (
    <button
      type="button"
      {...{ [KEEPS_PLACE]: "" }}
      aria-expanded={expanded}
      aria-label={expanded ? `Hide ${holds.length} again` : `Show ${holds.length} hidden`}
      data-mark={mark}
      className={cn(
        MARKED,
        "flex shrink-0 cursor-pointer items-center gap-1 px-1 text-muted-foreground/80 tabular-nums transition-colors select-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:outline-none focus-visible:ring-inset",
        className,
      )}
      onClick={() => {
        if (glides === undefined) {
          change();
        } else {
          glides(change);
        }
      }}
    >
      <Icon aria-hidden className="size-3.5 shrink-0" />
      {expanded ? "Hide again" : `${holds.length} hidden`}
    </button>
  );
}

/** Over a turn or under it, for all of it. */
function TurnHeader({ folds, rest, expanded, isBelow, children, trailing }: TurnHeaderProps) {
  const { toggle } = useContext(TimelineContext).open;
  return (
    <div
      className={cn(
        "group/timeline-row border-border/60 pe-0.5",
        isBelow ? "border-t pt-2 pb-1" : "border-b pt-1 pb-2",
      )}
    >
      <div className="relative flex items-center gap-1">
        {folds.length === 0 ? (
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
              folds.forEach(toggle);
            }}
          >
            {children}
            <FoldChevron isOpen={expanded} className="size-3.5 shrink-0" />
          </button>
        )}
        {rest !== undefined && <RestButton rest={rest} className="text-sm leading-relaxed" />}
        {trailing}
      </div>
    </div>
  );
}

/** `26s · 14 steps`, in the row under an answer whose turn has no line. It is always in sight, unlike the rest there. */
export function WorkBelow({ work }: { readonly work: WorkUnder }) {
  const { toggle } = useContext(TimelineContext).open;
  const { id, toggles, expanded, rest } = work;
  const mark = useMark((ids) => ids.has(id));
  const marked = { [NAMED]: id, "data-mark": mark };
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
  return toggles.length === 0 ? (
    <span {...marked} className={cn(MARKED, "text-muted-foreground")}>
      {says}
    </span>
  ) : (
    <>
      <button
        type="button"
        {...marked}
        {...{ [KEEPS_PLACE]: "" }}
        aria-expanded={expanded}
        className={cn(
          MARKED,
          "relative -mx-1 flex cursor-pointer items-center gap-1 px-1 text-start text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:outline-none pointer-coarse:after:absolute pointer-coarse:after:-inset-3",
        )}
        onClick={() => {
          toggles.forEach(toggle);
        }}
      >
        <span>{says.length === 0 ? "Work" : says}</span>
        <FoldChevron isOpen={expanded} className="size-3 shrink-0" />
      </button>
      {rest !== undefined && <RestButton rest={rest} />}
    </>
  );
}

/** A finished turn's work, folded over its answer. */
export const TurnFold = ({ row }: { readonly row: RowOf<"turn-fold"> }) => {
  const active = !row.expanded && row.activeAgents > 0 ? Plural.count(row.activeAgents, "active agent") : undefined;
  const label = row.label === "" && active === undefined ? "Work" : row.label;
  return (
    <TurnHeader
      folds={row.holds.length === 0 ? [] : row.toggles}
      rest={row.rest}
      expanded={row.expanded}
      isBelow={row.place === "below"}
      trailing={<RowTimestamp at={row.at} className="ms-auto" />}
    >
      <span>
        {label}
        {active !== undefined && (
          <>
            {label !== "" && " · "}
            <span className="whitespace-nowrap">{active}</span>
          </>
        )}
      </span>
    </TurnHeader>
  );
};

/** `Working for 12s`, over what the agent does now. */
export const Working = ({ row }: { readonly row: RowOf<"working"> }) => (
  <TurnHeader
    folds={row.holds.length === 0 ? [] : row.toggles}
    rest={row.rest}
    expanded={row.expanded}
    isBelow={row.place === "below"}
  >
    <span data-now="" className="whitespace-nowrap">
      Working for <ElapsedTime since={row.since} format={Elapsed.bySecond} />
    </span>
  </TurnHeader>
);

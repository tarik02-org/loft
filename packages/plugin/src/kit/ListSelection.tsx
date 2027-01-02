import { Button } from "@loft/ui/button";
import type { RowChoice } from "@loft/ui/ListRow";
import { XIcon } from "lucide-react";
import type { ReactNode } from "react";

import type { Several } from "../client/several.ts";

export const choiceOf = <Id,>(several: Several<Id>, id: Id): RowChoice => ({
  isChosen: several.ids.has(id),
  isChoosing: several.ids.size > 0,
  onTurn: () => {
    several.turn(id);
  },
  onReach: () => {
    several.reachTo(id);
  },
  onHold: () => {
    several.add(id);
  },
});

/** Leaves room below the last row, including when a sandbox action is still queued. */
export function ListActions({ children }: { readonly children: ReactNode }) {
  return (
    <div data-list-actions="" className="sticky bottom-0 z-10 mt-auto py-4 max-md:pb-3">
      <div className="glass divide-y rounded-xl border border-edge bg-popover/(--glass-opacity) text-sm shadow-lg">
        {children}
      </div>
    </div>
  );
}

interface SelectionBarProps {
  /** For assistive tech, such as "Actions for selected projects". */
  readonly label: string;
  readonly chosenCount: number;
  readonly detail?: string | undefined;
  readonly totalCount: number;
  readonly onAll: () => void;
  readonly onNone: () => void;
  readonly children: ReactNode;
}

/** Sticky glass action bar shown at the bottom of a compact list while rows are selected. */
export function SelectionBar(props: SelectionBarProps) {
  return props.chosenCount > 0 ? (
    <ListActions>
      <SelectionToolbar {...props} />
    </ListActions>
  ) : null;
}

/** A selection can share ListActions with another row, such as sandboxes waiting for their turn. */
export function SelectionToolbar({
  label,
  chosenCount,
  totalCount,
  detail,
  onAll,
  onNone,
  children,
}: SelectionBarProps) {
  return (
    <div role="toolbar" aria-label={label} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-2 py-1.5 ps-3">
      <span className="tabular-nums">
        {chosenCount} selected
        {detail !== undefined && <span className="text-muted-foreground"> · {detail}</span>}
      </span>
      {chosenCount < totalCount && (
        <Button size="xs" variant="ghost-muted" onClick={onAll}>
          Select all {totalCount}
        </Button>
      )}
      <span className="ms-auto flex items-center gap-1.5">
        {children}
        <Button size="icon-sm" variant="ghost-muted" aria-label="Clear selection" onClick={onNone}>
          <XIcon />
        </Button>
      </span>
    </div>
  );
}

import { Button } from "@loft/ui/button";
import { STEPS } from "@loft/ui/stepAlong";
import { cn } from "@loft/ui/utils";
import { CircleCheckIcon, CircleIcon, XIcon } from "lucide-react";
import type { KeyboardEvent, MouseEvent, ReactNode } from "react";

import type { Several } from "../client/several.ts";

/** Whether a row is one of several that something is to be done to. */
export interface RowChoice {
  readonly isChosen: boolean;
  /** Whether any is, so that a press chooses. */
  readonly isChoosing: boolean;
  readonly onTurn: () => void;
  /** With all from the one that was chosen last. */
  readonly onReach: () => void;
  readonly onHold: () => void;
}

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

export const chooseOnClick = (choice: RowChoice, { shiftKey }: MouseEvent) => {
  if (shiftKey) {
    choice.onReach();
  } else {
    choice.onTurn();
  }
};

/** `STEPS` of a list where several can be chosen: with Shift that chooses too. A row has Space itself. */
export const stepsChoosing = <Id,>(several: Several<Id>, idOf: (raw: string) => Id | undefined) => {
  const rowAt = (element: EventTarget | null) => {
    const raw = element instanceof Element ? element.closest("[data-setting]")?.getAttribute("data-setting") : null;
    return raw === null || raw === undefined ? undefined : idOf(raw);
  };
  return {
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      const from = rowAt(event.target);
      if (from === undefined || event.nativeEvent.isComposing) {
        STEPS.onKeyDown(event);
        return;
      }
      const { key, shiftKey, ctrlKey, metaKey } = event;
      if (key === "a" && (ctrlKey || metaKey)) {
        event.preventDefault();
        several.all();
      } else if (key === "Escape" && several.ids.size > 0) {
        event.preventDefault();
        event.stopPropagation();
        several.none();
      } else {
        STEPS.onKeyDown(event);
        const to = rowAt(document.activeElement);
        if (shiftKey && key.startsWith("Arrow") && to !== undefined && to !== from) {
          several.add(from);
          several.reachTo(to);
        }
      }
    },
  };
};

interface RowCheckboxProps {
  readonly name: string;
  readonly choice: RowChoice;
}

/** Sits over the row's leading icon when hovering, focusing, or selecting several rows. */
export function RowCheckbox({ name, choice }: RowCheckboxProps) {
  const { isChosen, isChoosing } = choice;
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={isChosen}
      aria-label={`Select ${name}`}
      className={cn(
        "absolute start-0 top-0 flex h-11 max-h-full w-9 cursor-pointer items-start justify-center pt-2 outline-none md:pt-1.5",
        !isChoosing &&
          "opacity-0 focus-visible:opacity-100 pointer-coarse:pointer-events-none pointer-fine:group-hover/row:opacity-100",
      )}
      onClick={(event) => {
        chooseOnClick(choice, event);
      }}
    >
      <span className="flex h-6 items-center rounded-full in-focus-visible:ring-2 in-focus-visible:ring-ring md:h-5">
        {isChosen ? (
          <CircleCheckIcon aria-hidden className="size-4.5 text-link max-md:size-5" />
        ) : (
          <CircleIcon aria-hidden className="size-4.5 text-faint-foreground max-md:size-5" />
        )}
      </span>
    </button>
  );
}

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

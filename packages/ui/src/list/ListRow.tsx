import { CircleCheckIcon, CircleIcon } from "lucide-react";
import { useId } from "react";
import type { KeyboardEvent, MouseEvent, ReactNode } from "react";

import { STEP } from "#/base/stepAlong.ts";
import { cn } from "#/base/utils.ts";
import { ShownMark } from "#/settings/ShownThing.tsx";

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

const chooseOnClick = (choice: RowChoice, { shiftKey }: MouseEvent) => {
  if (shiftKey) {
    choice.onReach();
  } else {
    choice.onTurn();
  }
};

interface ListRowProps {
  /** What an address names it by, and what its list stays at; `null` for what nobody comes for. */
  readonly id: string | null;
  /** A small icon or picture. */
  readonly mark?: ReactNode;
  readonly title: ReactNode;
  /** What its button is called, where all that it says would be too much. */
  readonly label?: string;
  /** For what is at rest or done, beside others that are not. */
  readonly isQuiet?: boolean;
  /** Right after the title. */
  readonly badge?: ReactNode;
  /** At the end of its first line. */
  readonly end?: ReactNode;
  /** Its second line. */
  readonly detail?: ReactNode;
  /** At the end of its second line. */
  readonly detailEnd?: ReactNode;
  /** Below that, such as why something went wrong. */
  readonly note?: ReactNode;
  /** How it does. It stands beside all that, and below it on a phone. */
  readonly state?: ReactNode;
  /** Before all of it: how deep it is among others, and what folds them. */
  readonly lead?: ReactNode;
  /** What can be done with it, such as its menu. */
  readonly controls?: ReactNode;
  /** Given in a list where several can be chosen, with what its checkbox is called after. */
  readonly choice?: (RowChoice & { readonly name: string }) | undefined;
  /** Nothing happens on a press without it. */
  readonly onOpen?: (() => void) | undefined;
  readonly onKeyDown?: (event: KeyboardEvent) => void;
  /** Below the row, for more than a line of text. */
  readonly children?: ReactNode;
}

const PRESSED =
  "cursor-pointer outline-none after:absolute after:inset-0 after:rounded-[inherit] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:bg-accent";

/** One of a long list. All such lists are made of it, so that they look alike; most leave some of its places empty. */
export function ListRow({
  id,
  mark,
  title,
  label,
  isQuiet = false,
  badge,
  end,
  detail,
  detailEnd,
  note,
  state,
  lead,
  controls,
  choice,
  onOpen,
  onKeyDown,
  children,
}: ListRowProps) {
  const textId = useId();
  const hasDetail = (detail !== undefined && detail !== "") || detailEnd !== undefined;
  const text = (
    <>
      {mark !== undefined && (
        <span
          className={cn(
            "flex h-6 w-4.5 shrink-0 items-center justify-center text-icon-muted md:h-5",
            choice !== undefined &&
              (choice.isChoosing
                ? "invisible"
                : "pointer-fine:group-hover/row:invisible group-has-[[role=checkbox]:focus-visible]/row:invisible"),
          )}
        >
          {mark}
        </span>
      )}
      <span id={textId} className="min-w-0 flex-1">
        <span className="flex items-center gap-2 leading-6 max-md:text-base md:leading-5">
          <span
            className={cn(
              "min-w-0 truncate",
              badge === undefined && "flex-1",
              isQuiet ? "max-md:text-muted-foreground" : "font-medium",
            )}
          >
            {title}
          </span>
          {badge}
          {end !== undefined && (
            <span className="ms-auto flex max-w-1/2 shrink-0 gap-2 overflow-hidden text-faint-foreground tabular-nums max-md:text-sm md:text-xs">
              {end}
            </span>
          )}
        </span>
        {hasDetail && (
          <span className="flex gap-2 text-faint-foreground max-md:text-sm md:text-xs">
            <span className="line-clamp-2 min-w-0 flex-1 wrap-anywhere md:line-clamp-1">{detail}</span>
            {detailEnd !== undefined && <span className="shrink-0 tabular-nums">{detailEnd}</span>}
          </span>
        )}
        {note !== undefined && (
          <span className="line-clamp-2 text-muted-foreground max-md:text-sm md:text-xs">{note}</span>
        )}
      </span>
    </>
  );
  const shape = cn(
    "flex min-w-0 flex-1 gap-2.5 rounded-(--control-radius) px-2 py-2 text-start md:py-1.5",
    hasDetail ? "min-h-14 md:min-h-12" : "min-h-11 md:min-h-8",
  );

  return (
    <div
      data-list-row=""
      data-setting={id ?? undefined}
      data-anchor={id ?? undefined}
      data-chosen={choice?.isChosen === true ? "" : undefined}
      className={cn(
        "group/row relative flex flex-wrap items-center gap-x-1 rounded-(--control-radius) text-sm select-none data-chosen:bg-chosen",
        onOpen !== undefined && "md:hover:bg-accent/60",
      )}
    >
      <ShownMark id={id} />
      {lead}
      <div {...(onOpen !== undefined && STEP)} className="flex min-w-0 flex-1 items-center">
        {onOpen === undefined ? (
          <div className={shape}>{text}</div>
        ) : (
          <button
            type="button"
            data-row=""
            aria-label={label}
            aria-describedby={label === undefined ? undefined : textId}
            aria-pressed={choice?.isChoosing === true ? choice.isChosen : undefined}
            className={cn(shape, PRESSED)}
            onClick={(event) => {
              const isForChoice = choice?.isChoosing === true || event.shiftKey || event.metaKey || event.ctrlKey;
              if (choice !== undefined && isForChoice) {
                chooseOnClick(choice, event);
              } else {
                onOpen();
              }
            }}
            onKeyDown={(event) => {
              if (choice !== undefined && event.key === " ") {
                event.preventDefault();
                choice.onTurn();
              } else {
                onKeyDown?.(event);
              }
            }}
          >
            {text}
          </button>
        )}
        {choice !== undefined && <RowCheckbox choice={choice} />}
      </div>
      {state !== undefined && state !== false && (
        <div className="flex shrink-0 items-center gap-2 empty:hidden max-sm:order-last max-sm:-mt-2 max-sm:basis-full max-sm:ps-9 max-sm:pb-2 sm:relative [&_:is(a,button)]:relative">
          {state}
        </div>
      )}
      {controls !== undefined && controls !== false && (
        <div className="relative me-1 flex shrink-0 items-center gap-1 empty:hidden">{controls}</div>
      )}
      {children !== undefined && children !== false && children !== null && (
        <div
          className={cn(
            "order-last -mt-1.5 basis-full px-2 pb-2 text-faint-foreground empty:hidden max-md:text-sm md:pb-1.5 md:text-xs [&_:is(a,button)]:relative",
            mark !== undefined && "ps-9",
          )}
        >
          {children}
        </div>
      )}
    </div>
  );
}

/** Lies over the mark of a row while the pointer or the focus is there, or several are being chosen. */
function RowCheckbox({ choice }: { readonly choice: NonNullable<ListRowProps["choice"]> }) {
  const { name, isChosen, isChoosing } = choice;
  return (
    <span className="relative z-1 order-first w-0 self-stretch">
      <button
        type="button"
        role="checkbox"
        aria-checked={isChosen}
        aria-label={`Select ${name}`}
        className={cn(
          "absolute start-0 top-0 flex h-11 max-h-full w-9 cursor-pointer items-start justify-center pt-2 outline-none md:pt-1.5",
          // A finger that pulls here chooses, and scrolls everywhere else.
          isChoosing
            ? "touch-none"
            : "opacity-0 focus-visible:opacity-100 pointer-coarse:pointer-events-none pointer-fine:group-hover/row:opacity-100",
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
    </span>
  );
}

import { createContext, useContext, useEffect, useEffectEvent } from "react";
import type { ComponentProps, ReactElement, ReactNode } from "react";

import { FoldChevron } from "#/motion/FoldChevron.tsx";
import type { MenuEntry } from "#/base/ContextMenu.tsx";
import { Fold } from "#/motion/Fold.tsx";
import { useCarriedRow } from "#/motion/dragging.tsx";
import type { CarryRow } from "#/motion/dragging.tsx";
import type { Toggles } from "#/page/kept.ts";
import { Tip } from "#/base/Tip.tsx";
import { cn } from "#/base/utils.ts";

// What the blocks beside a thread are made of, those of plugins too. A block draws rows, or nothing when it has nothing
// to say. In rest it has one line or two, and the rest of it unfolds.

/** What a block may do with its place in the card. */
interface BlockPlace {
  /** What is unfolded in it. */
  readonly folds: Toggles;
  /** Puts entries at the top of its menu, until what it answers is called. */
  readonly offer: (entries: () => ReadonlyArray<MenuEntry>) => () => void;
  /** Whether the thread is in sight: what is asked again and again is asked only then. */
  readonly isInSight: boolean;
}
export const BlockContext = createContext<BlockPlace>({
  folds: { has: () => false, toggle: () => undefined },
  offer: () => () => undefined,
  isInSight: true,
});
export const useIsBlockInSight = (): boolean => useContext(BlockContext).isInSight;

/** What can be done with a block, in its menu. Asked when that opens. */
export function useBlockMenu(entries: () => ReadonlyArray<MenuEntry>): void {
  const { offer } = useContext(BlockContext);
  const ask = useEffectEvent(entries);
  useEffect(() => offer(() => ask()), [offer]);
}

interface GlanceRowProps extends Omit<ComponentProps<"button">, "title"> {
  readonly icon: ReactNode;
  /** How much, or how it does, at the right edge in a word or two. */
  readonly detail?: ReactNode;
  /** More about it than there is room for. Without it, a name that is cut is told whole. */
  readonly tip?: string | undefined;
  /** Under its name, such as a bar. */
  readonly below?: ReactNode;
  /** For something that a message can speak of: it is dragged there by all of the row. */
  readonly onCarry?: CarryRow | undefined;
  /** What it is made up of, unfolded by the arrow behind its name. */
  readonly parts?: {
    /** Tells it from others in the block. */
    readonly name: string;
    /** What the arrow is called. */
    readonly label: string;
    readonly body: ReactNode;
  };
}

/** Something that the thread has to do with. A click leads to where more of it is. */
export function GlanceRow({ icon, detail, tip, below, onCarry, parts, className, children, ...props }: GlanceRowProps) {
  const { folds } = useContext(BlockContext);
  const carried = useCarriedRow(onCarry);
  const isOpen = parts !== undefined && folds.has(parts.name);
  return (
    <>
      <Tip says={tip ?? (typeof children === "string" ? children : undefined)} whenCut={tip === undefined} side="left">
        <div
          {...carried}
          className="group/row relative rounded-md px-2 text-[0.8125rem] text-foreground/85 has-[>div>button:first-of-type:hover]:bg-accent has-data-popup-open:bg-accent"
        >
          <div className="flex h-7 min-w-0 items-center gap-2 pointer-coarse:h-9">
            <span className="flex size-4 shrink-0 items-center justify-center text-muted-foreground [&>svg]:size-3.5">
              {icon}
            </span>
            {/* It is all of the row, under what else can be pressed there. */}
            <button
              type="button"
              className={cn(
                "min-w-0 cursor-pointer truncate text-start outline-none before:absolute before:inset-0 before:rounded-md focus-visible:before:ring-2 focus-visible:before:ring-ring focus-visible:before:ring-inset",
                onCarry === undefined && "pointer-fine:select-text",
                className,
              )}
              {...props}
            >
              {children}
            </button>
            {parts !== undefined && (
              <button
                type="button"
                aria-expanded={isOpen}
                aria-label={parts.label}
                className="relative -ms-1.5 grid size-5 shrink-0 cursor-pointer place-items-center rounded-sm text-muted-foreground opacity-0 outline-none group-hover/row:opacity-100 hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring aria-expanded:opacity-100 pointer-coarse:size-8 pointer-coarse:opacity-100"
                onClick={() => {
                  folds.toggle(parts.name);
                }}
              >
                <FoldChevron isOpen={isOpen} className="size-3" />
              </button>
            )}
            {detail !== undefined && (
              <span className="ms-auto flex max-w-3/4 shrink-0 items-center gap-1 truncate text-xs text-muted-foreground tabular-nums">
                {detail}
              </span>
            )}
          </div>
          {below !== undefined && <div className="ps-6 pb-2">{below}</div>}
        </div>
      </Tip>
      {parts !== undefined && (
        <Fold open={isOpen}>
          <div className="grid gap-1 ps-8 pe-2 pb-2 text-xs text-muted-foreground tabular-nums">{parts.body}</div>
        </Fold>
      )}
    </>
  );
}

/** One line of what something is made up of. */
export const GlancePart = ({ label, children }: { readonly label: string; readonly children: ReactNode }) => (
  <p className="flex justify-between gap-3">
    <span className="min-w-0 truncate">{label}</span>
    <span className="shrink-0">{children}</span>
  </p>
);

/** The part of a row that tells how full something is, from 0 to 100, with a mark on the way. */
export const GlanceBar = ({
  fill,
  mark,
  tone = "quiet",
}: {
  readonly fill: number;
  readonly mark?: number | undefined;
  readonly tone?: "quiet" | "warning" | "error";
}) => (
  <span className="relative block h-[3px] rounded-sm bg-muted-foreground/25 forced-colors:outline">
    {fill > 0 && (
      <span
        className={cn(
          "absolute inset-y-0 start-0 rounded-sm forced-colors:bg-[Highlight]",
          { quiet: "bg-muted-foreground", warning: "bg-warning", error: "bg-error" }[tone],
        )}
        style={{ width: `max(${Math.min(100, fill)}%, 3px)` }}
      />
    )}
    {mark !== undefined && (
      <span
        aria-hidden
        className="absolute -inset-y-[2px] w-px bg-foreground/50"
        style={{ insetInlineStart: `clamp(1px, ${mark}%, calc(100% - 2px))` }}
      />
    )}
  </span>
);

interface GlanceRowsProps {
  /** Those that matter most first, each with a key. */
  readonly rows: ReadonlyArray<ReactElement>;
  /** What more of them are called, such as "environments". */
  readonly of: string;
}

/** Several rows: two at most in rest, the second of which unfolds the others. */
export function GlanceRows({ rows, of }: GlanceRowsProps) {
  const { folds } = useContext(BlockContext);
  if (rows.length <= 2) {
    return rows;
  }
  const isOpen = folds.has("rows");
  return (
    <>
      {rows[0]}
      <Fold open={isOpen}>{rows.slice(1)}</Fold>
      <GlanceRow
        icon={<FoldChevron isOpen={isOpen} />}
        aria-expanded={isOpen}
        className="text-muted-foreground"
        onClick={() => {
          folds.toggle("rows");
        }}
      >
        {isOpen ? "Less" : `${rows.length - 1} more ${of}`}
      </GlanceRow>
    </>
  );
}

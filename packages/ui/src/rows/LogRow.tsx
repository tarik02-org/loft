import { Tip } from "#/base/Tip.tsx";
import { Fold } from "#/motion/Fold.tsx";
import { FoldChevron } from "#/motion/FoldChevron.tsx";
import { onResize } from "#/page/onResize.ts";
import { cn } from "#/base/utils.ts";
import { createContext, use, useId, useLayoutEffect, useRef } from "react";
import type { ComponentProps, KeyboardEvent, ReactNode, SyntheticEvent } from "react";

// The rows of what the agent did: a mark, one line of text, and what stands at its end.

/** In pixels, as a browser rounds where it scrolls to. */
const NEAR_END = 4;

const GroupContext = createContext(false);

/** The rows of one thing, a step inwards and closer together. */
export const LogGroup = ({ children }: { readonly children: ReactNode }) => (
  <GroupContext value>
    <div className="flex min-w-0 flex-col ps-4">{children}</div>
  </GroupContext>
);

interface LogLine {
  readonly icon: ReactNode;
  readonly label: ReactNode;
  /** Right after the label, and no part of the button: what is in one is not told to screen readers. */
  readonly beside?: ReactNode;
  readonly trailing?: ReactNode;
  /** Keep an action at the end out of the button that unfolds the row. */
  readonly hasAction?: boolean;
  readonly preview?: ReactNode;
  /** Whether the label may take several lines, instead of being cut. */
  readonly wrapLabel?: boolean;
}

const RING =
  "rounded-md focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:outline-none focus-visible:ring-inset";
const ROW = "group/timeline-row relative w-full min-w-0 rounded-md px-0.5 text-start";
const PRESSED = "cursor-pointer transition-colors";

interface LineProps extends LogLine {
  /** What the line does as a button, but for what is beside its label. */
  readonly button?: Omit<ComponentProps<"div">, "className" | "children"> | undefined;
}

function Line({ icon, label, beside, trailing, preview, hasAction = false, wrapLabel = false, button }: LineProps) {
  const isApart = beside !== undefined || hasAction;
  const ring = button !== undefined && RING;
  const line = (
    <div
      {...(isApart ? {} : button)}
      className={cn(
        "flex min-h-6 min-w-0 gap-1.5 text-sm leading-relaxed select-none **:select-none",
        wrapLabel ? "items-start" : "items-center",
        !isApart && ring,
      )}
    >
      <div
        {...(isApart ? button : {})}
        className={cn("flex min-w-0 gap-1.5", isApart && ring, beside === undefined && "flex-1")}
      >
        {/* As high as a line of the text, to stand in the middle of the first one. */}
        <span className="flex h-lh min-w-6 shrink-0 items-center justify-center">{icon}</span>
        <div
          className={cn(
            "min-w-0 flex-1 text-secondary-label",
            wrapLabel ? "wrap-anywhere" : "truncate **:whitespace-nowrap",
          )}
        >
          {label}
        </div>
      </div>
      {beside !== undefined && (
        <div className="me-auto flex max-w-1/2 shrink-0 flex-wrap items-baseline gap-x-1.5">{beside}</div>
      )}
      {trailing}
    </div>
  );
  return preview === undefined ? (
    line
  ) : (
    <Tip fitRow says={preview}>
      {line}
    </Tip>
  );
}

interface LogRowProps extends LogLine {
  /** What a press on it does, also on what is below its line. Its line is the button then. */
  readonly onPress?: (() => void) | undefined;
  /** What it is called, where that is not what it reads. */
  readonly name?: string | undefined;
  /** Given where a press unfolds it. */
  readonly expanded?: boolean | undefined;
  /** What stands below its line, which can be selected and pressed by itself. */
  readonly children?: ReactNode;
}

export function LogRow({ onPress, name, expanded, children, ...line }: LogRowProps) {
  const isInGroup = use(GroupContext);
  const below = useId();
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      onPress?.();
    }
  };
  return (
    <div
      role="presentation"
      onClick={onPress}
      className={cn(ROW, !isInGroup && "py-0.5", onPress !== undefined && PRESSED)}
    >
      <Line
        {...line}
        button={
          onPress && {
            role: "button",
            tabIndex: 0,
            "aria-label": name,
            "aria-expanded": expanded,
            "aria-controls": children === undefined ? undefined : below,
            onKeyDown,
          }
        }
      />
      {children !== undefined && <div id={below}>{children}</div>}
    </div>
  );
}

/** One that is a button and nothing else. */
export function LogButton({
  icon,
  label,
  trailing,
  ...button
}: Pick<LogLine, "icon" | "label" | "trailing"> & Omit<ComponentProps<"button">, "className" | "children">) {
  const isInGroup = use(GroupContext);
  return (
    <button {...button} type="button" className={cn(ROW, PRESSED, RING, !isInGroup && "py-0.5")}>
      <Line icon={icon} label={label} trailing={trailing} />
    </button>
  );
}

/** At the end of a row that unfolds. */
export const RowChevron = ({ isOpen }: { readonly isOpen: boolean }) => (
  <FoldChevron isOpen={isOpen} className="size-3 shrink-0 text-icon-muted opacity-70" />
);

const DETAILS = {
  panel: "ms-1 mt-0.5 mb-1.5 pb-2",
  tight: "ms-1 my-0.5",
  text: "ms-7 max-h-96 overflow-auto ps-0.5 pe-2 py-1 select-text",
} as const;

interface LogDetailsProps {
  readonly look?: keyof typeof DETAILS;
  /** Whether more is written at its end, where somebody who is there stays. */
  readonly grows?: boolean;
  readonly children: ReactNode;
}

const stop = (event: SyntheticEvent) => {
  event.stopPropagation();
};

/** What a row unfolds. Pressed here, it is not the row that is pressed. */
export function LogDetails({ look = "panel", grows = false, children }: LogDetailsProps) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const scroller = box.current;
    const text = scroller?.firstElementChild ?? null;
    if (!grows || scroller === null || text === null) {
      return undefined;
    }
    let height = 0;
    return onResize([text], () => {
      // By its height before: now it has grown away from the end.
      if (height - scroller.scrollTop - scroller.clientHeight <= NEAR_END || height === 0) {
        scroller.scrollTop = scroller.scrollHeight;
      }
      height = scroller.scrollHeight;
    });
  }, [grows]);
  return (
    <div role="presentation" ref={box} className={cn("cursor-auto", DETAILS[look])} onClick={stop} onPointerDown={stop}>
      {children}
    </div>
  );
}

export const RowDetails = ({ isOpen, children }: { readonly isOpen: boolean; readonly children: ReactNode }) => (
  <Fold open={isOpen}>
    <LogDetails>{children}</LogDetails>
  </Fold>
);

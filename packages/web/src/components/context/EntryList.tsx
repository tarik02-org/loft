import { estimatedTokens } from "@loft/domain/ThreadContext";
import { Button } from "@loft/ui/button";
import { State } from "@loft/ui/notes";
import { onResize } from "@loft/ui/onResize";
import { Tip } from "@loft/ui/Tip";
import { useDrawn } from "@loft/ui/useDrawn";
import type { SetDrawn } from "@loft/ui/useDrawn";
import { useNow } from "@loft/ui/useNow";
import { cn } from "@loft/ui/utils";
import * as Elapsed from "@loft/utils/Elapsed";
import { TextIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { aboutTokens, shareLabel } from "@loft/client/context/contextParts";
import type { Entry } from "@loft/client/context/contextPieces";

/** Each row is as high as this, in pixels, so that thousands of them have their places without being drawn. */
const ROW = 48;
/** How many are drawn above and below those in sight: the next ones that a person comes to with the keyboard. */
const AROUND = 8;

const STEPS: Readonly<Record<string, number>> = { ArrowDown: 1, ArrowUp: -1, Home: -Infinity, End: Infinity };

interface EntryRowProps {
  readonly entry: Entry;
  /** The tokens of all that the agent has. */
  readonly whole: number;
  readonly now: number;
  /** Whether others that the agent still has are beside those that are summed up. */
  readonly isMixed: boolean;
  readonly setDrawn: SetDrawn;
  readonly onGo: (entry: Entry) => void;
  readonly onRead: (entry: Entry) => void;
  readonly onFocus: () => void;
  readonly onBlur: () => void;
  /** Goes on by so many rows. */
  readonly onStep: (step: number) => void;
}

function EntryRow({ entry, whole, now, isMixed, setDrawn, onGo, onRead, onFocus, onBlur, onStep }: EntryRowProps) {
  const { title, who, beside, size, at, isHere, piece } = entry;
  const tokens = size === undefined ? undefined : estimatedTokens(size);
  return (
    <>
      <button
        ref={(element) => {
          setDrawn(entry.key, element);
        }}
        type="button"
        className="grid h-full min-w-0 flex-1 cursor-pointer grid-cols-[minmax(0,1fr)_auto_2.25rem] content-center items-baseline gap-x-2 rounded-lg px-2 text-start outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        onFocus={onFocus}
        onBlur={onBlur}
        onKeyDown={(event) => {
          const step = STEPS[event.key];
          if (step !== undefined) {
            event.preventDefault();
            onStep(step);
          }
        }}
        onClick={() => {
          onGo(entry);
        }}
      >
        <Tip says={title} whenCut>
          <span className={cn("truncate text-sm", !isHere && "text-muted-foreground")}>{title}</span>
        </Tip>
        <span className={cn("text-end text-xs tabular-nums", !isHere && "text-muted-foreground")}>
          {tokens !== undefined && aboutTokens(tokens)}
        </span>
        <span className="text-end text-xs text-muted-foreground tabular-nums">
          {isHere && tokens !== undefined && shareLabel(tokens, whole)}
        </span>
        <span className="col-span-full flex min-w-0 gap-x-1.5 text-xs text-muted-foreground">
          <span className="min-w-0 truncate">
            {[who, Elapsed.since(at, now), ...(beside === undefined ? [] : [`with ${beside}`])].join(" · ")}
          </span>
          {!isHere && isMixed && <State tone="quiet">Compacted</State>}
        </span>
      </button>
      {piece === undefined ? (
        // The numbers stand below each other.
        <span className="size-7 shrink-0 sm:size-6" />
      ) : (
        <Tip says="Read">
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={`Read: ${title}`}
            onFocus={onFocus}
            onBlur={onBlur}
            onClick={() => {
              onRead(entry);
            }}
          >
            <TextIcon />
          </Button>
        </Tip>
      )}
    </>
  );
}

/**
 * The rows that are drawn, and where they are. While the pointer is over them they stay as they are, so that nobody
 * presses what has just come under it. What comes otherwise moves nothing that is in sight.
 */
function useRows(entries: ReadonlyArray<Entry>, from: string | undefined) {
  const scroll = useRef<HTMLDivElement>(null);
  const [{ first, count }, setSeen] = useState({ first: 0, count: 0 });
  const [isPointed, setIsPointed] = useState(false);
  const [shown, setShown] = useState(entries);
  if (shown !== entries && (!isPointed || shown.length === 0)) {
    setShown(entries);
  }

  useEffect(() => {
    const element = scroll.current;
    if (element === null) {
      return undefined;
    }
    // It is another place only after a whole row.
    const look = () => {
      const next = { first: Math.floor(element.scrollTop / ROW), count: Math.ceil(element.clientHeight / ROW) + 1 };
      setSeen((seen) => (seen.first === next.first && seen.count === next.count ? seen : next));
    };
    const enter = () => {
      setIsPointed(true);
    };
    const leave = () => {
      setIsPointed(false);
    };
    const stopSizes = onResize([element], look);
    element.addEventListener("scroll", look, { passive: true });
    element.addEventListener("pointerenter", enter);
    element.addEventListener("pointerleave", leave);
    return () => {
      stopSizes();
      element.removeEventListener("scroll", look);
      element.removeEventListener("pointerenter", enter);
      element.removeEventListener("pointerleave", leave);
    };
  }, []);

  const start = useRef(shown.findIndex(({ key }) => key === from));
  useLayoutEffect(() => {
    if (start.current !== -1 && scroll.current !== null) {
      scroll.current.scrollTop = start.current * ROW - scroll.current.clientHeight / 2;
    }
  }, []);

  const before = useRef(shown);
  useLayoutEffect(() => {
    const element = scroll.current;
    const was = before.current;
    before.current = shown;
    // At the very top one sees what is first now.
    if (element === null || was === shown || element.scrollTop === 0) {
      return;
    }
    const index = Math.floor(element.scrollTop / ROW);
    const next = shown.findIndex(({ key }) => key === was[index]?.key);
    if (next !== -1) {
      element.scrollTop += (next - index) * ROW;
    }
  }, [shown]);

  return { scroll, shown, isNear: (index: number) => index >= first - AROUND && index < first + count + AROUND };
}

interface EntryListProps extends Pick<EntryRowProps, "whole" | "isMixed" | "onGo" | "onRead"> {
  readonly label: string;
  readonly entries: ReadonlyArray<Entry>;
  /** The one that a person comes back from. */
  readonly from: string | undefined;
}

/** Rows of any number, of which only those near what is in sight are drawn. */
export function EntryList({ label, entries, from, whole, isMixed, onGo, onRead }: EntryListProps) {
  const now = useNow();
  const { scroll, shown, isNear } = useRows(entries, from);
  /** The row that has the focus is drawn wherever it is, or the focus would be lost. */
  const [focused, setFocused] = useState(from);
  /** The one that keys lead to, which may not be drawn yet. */
  const wanted = useRef(from);
  const { drawn, setDrawn } = useDrawn();

  useLayoutEffect(() => {
    if (wanted.current !== undefined && wanted.current === focused) {
      wanted.current = undefined;
      const button = drawn.current.get(focused);
      button?.scrollIntoView({ block: "nearest" });
      button?.focus({ preventScroll: true });
    }
  }, [focused, drawn]);

  return (
    <div ref={scroll} className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain px-1 py-1">
      <ul aria-label={label} className="relative" style={{ height: shown.length * ROW }}>
        {shown.map((entry, index) =>
          isNear(index) || entry.key === focused ? (
            <li
              key={entry.key}
              aria-posinset={index + 1}
              aria-setsize={shown.length}
              className="absolute inset-x-0 flex items-center gap-1 pe-1"
              style={{ height: ROW, top: index * ROW }}
            >
              <EntryRow
                entry={entry}
                whole={whole}
                now={now}
                isMixed={isMixed}
                setDrawn={setDrawn}
                onGo={onGo}
                onRead={onRead}
                onFocus={() => {
                  setFocused(entry.key);
                }}
                onBlur={() => {
                  // Not when keys have just led to another one.
                  setFocused((key) => (key === entry.key ? undefined : key));
                }}
                onStep={(step) => {
                  const next = shown[Math.min(shown.length - 1, Math.max(0, index + step))];
                  if (next !== undefined && next !== entry) {
                    wanted.current = next.key;
                    setFocused(next.key);
                  }
                }}
              />
            </li>
          ) : null,
        )}
      </ul>
    </div>
  );
}

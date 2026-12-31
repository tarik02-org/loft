import { useOutline } from "@loft/client/queries/threads";
import { positionOf } from "@loft/client/thread/find";
import { useThreadId } from "@loft/client/thread/longParts";
import { useThreadView } from "@loft/client/thread/openThread";
import type { OpenThread } from "@loft/client/thread/openThread";
import { inSightOf, landmarks, outlineState } from "@loft/client/thread/outline";
import { wantedInThread } from "@loft/client/thread/wanted";
import type { OutlinedMessage } from "@loft/domain/Outline";
import { FOLDING } from "@loft/ui/foldMotion";
import { onResize } from "@loft/ui/onResize";
import { useDrawn } from "@loft/ui/useDrawn";
import { cn } from "@loft/ui/utils";
import { useEffect, useEffectEvent, useState } from "react";
import type { KeyboardEvent, RefObject } from "react";

import { ROW, rowsBetween } from "#/components/timeline/nearRows.ts";

/** One sees a few messages without help. */
const LEAST = 4;
/** What the longest line takes with the room beside it, in pixels: the text begins behind that. */
const ROOM = 44;
/** From one line to the next where there is room for all, in pixels. */
const STEP = 8;

const scrollerIn = (root: Element | null) => root?.querySelector<HTMLElement>("[data-anchored-scroll]") ?? undefined;

interface OutlineProps {
  readonly thread: OpenThread;
  /** What the rows of the thread are in. */
  readonly root: RefObject<HTMLElement | null>;
}

/** A line for each message of a thread, beside its text: where one is in it, and a way to each. For who has a mouse. */
export function Outline({ thread, root }: OutlineProps) {
  const threadId = useThreadId();
  const [hasRoom, setHasRoom] = useState(false);
  const state = useThreadView(thread, outlineState);
  const { data: outline } = useOutline(threadId, hasRoom ? state : undefined);
  const messages = landmarks(outline?.messages ?? []);
  /** The positions between which all is that is in sight. */
  const [[from, to], setInSight] = useState<readonly [number, number]>([0, 0]);
  const [first, last] = inSightOf(messages, from, to);

  const measure = () => {
    const scroller = scrollerIn(root.current);
    const text = scroller?.firstElementChild;
    // A tab in the back has no size.
    if (scroller !== undefined && text instanceof HTMLElement && scroller.clientHeight > 0) {
      const room = text.getBoundingClientRect().left - scroller.getBoundingClientRect().left;
      setHasRoom(room >= ROOM && window.matchMedia("(hover: hover) and (pointer: fine)").matches);
    }
  };
  const look = () => {
    const scroller = scrollerIn(root.current);
    // Rows are in no order while something unfolds.
    if (scroller === undefined || scroller.querySelector(`[${FOLDING}]`) !== null) {
      return;
    }
    const { top, bottom } = scroller.getBoundingClientRect();
    const { turns } = thread.view.getState();
    // What goes on now is behind all that has a place.
    const positions = rowsBetween([...scroller.getElementsByClassName(ROW)], top, bottom).map((row) =>
      positionOf(turns, row instanceof HTMLElement ? (row.dataset["anchor"] ?? "") : ""),
    );
    if (positions.length > 0) {
      const next = [Math.min(...positions), Math.max(...positions)] as const;
      setInSight((now) => (now[0] === next[0] && now[1] === next[1] ? now : next));
    }
  };
  const onSize = useEffectEvent(() => {
    measure();
    look();
  });
  const onScroll = useEffectEvent(look);
  useEffect(() => {
    const scroller = scrollerIn(root.current);
    const text = scroller?.firstElementChild;
    if (scroller === undefined || text === null || text === undefined) {
      return undefined;
    }
    const scrolled = () => {
      onScroll();
    };
    scroller.addEventListener("scroll", scrolled, { passive: true });
    const stop = onResize([scroller, text], () => {
      onSize();
    });
    return () => {
      scroller.removeEventListener("scroll", scrolled);
      stop();
    };
  }, [root]);
  return hasRoom && messages.length >= LEAST ? (
    <Lines
      messages={messages}
      first={first}
      last={last}
      onGo={({ position }) => {
        wantedInThread.want(threadId, { place: { _tag: "Text", position }, words: [] });
      }}
      onWheel={(by) => {
        scrollerIn(root.current)?.scrollBy({ top: by });
      }}
    />
  ) : null;
}

interface LinesProps {
  readonly messages: ReadonlyArray<OutlinedMessage>;
  /** Of those in sight. */
  readonly first: number;
  readonly last: number;
  readonly onGo: (message: OutlinedMessage) => void;
  readonly onWheel: (by: number) => void;
}

/** By how far one is from the line that is pointed at. */
const LENGTHS = ["w-6", "w-4", "w-2.5"];

function Lines({ messages, first, last, onGo, onWheel }: LinesProps) {
  const [pointed, setPointed] = useState<number>();
  const { drawn, setDrawn } = useDrawn();
  const shown = pointed === undefined ? undefined : messages[pointed];
  const part = pointed === undefined ? 0 : pointed / (messages.length - 1);
  // The keyboard comes to where one is, and goes on from there.
  const reached = pointed ?? Math.min(Math.max(last, 0), messages.length - 1);
  const move = (event: KeyboardEvent) => {
    const to = {
      ArrowDown: Math.min(reached + 1, messages.length - 1),
      ArrowUp: Math.max(reached - 1, 0),
      Home: 0,
      End: messages.length - 1,
    }[event.key];
    if (to !== undefined) {
      event.preventDefault();
      drawn.current.get(String(messages[to]?.position))?.focus();
    }
  };
  return (
    <div className="pointer-events-none absolute inset-y-0 left-0 z-20 flex items-center py-12 transition-opacity duration-(--fold-duration) motion-reduce:transition-none starting:opacity-0">
      <div
        role="toolbar"
        tabIndex={-1}
        aria-label="Messages"
        aria-orientation="vertical"
        className="pointer-events-auto relative flex max-h-full w-9 flex-col"
        style={{ height: messages.length * STEP }}
        onKeyDown={move}
        onPointerLeave={() => {
          setPointed(undefined);
        }}
        // It lies over what scrolls.
        onWheel={({ deltaY }) => {
          onWheel(deltaY);
        }}
      >
        {messages.map((message, index) => (
          <button
            key={message.position}
            ref={(element) => {
              setDrawn(String(message.position), element);
            }}
            type="button"
            aria-label={message.text === "" ? "Message" : message.text}
            aria-current={index >= first && index <= last ? "location" : undefined}
            tabIndex={index === reached ? 0 : -1}
            className="group/line flex min-h-0 flex-1 cursor-pointer items-center ps-3 outline-none"
            onPointerEnter={() => {
              setPointed(index);
            }}
            onFocus={() => {
              setPointed(index);
            }}
            onBlur={() => {
              setPointed(undefined);
            }}
            // Who writes goes on writing.
            onMouseDown={(event) => {
              event.preventDefault();
            }}
            onClick={() => {
              onGo(message);
            }}
          >
            <span
              className={cn(
                "h-0.5 max-h-full shrink-0 rounded-full transition-[width,background-color] duration-(--fold-duration) ease-(--fold-ease) motion-reduce:transition-none",
                (pointed === undefined ? undefined : LENGTHS[Math.abs(index - pointed)]) ?? "w-2",
                message.who === "person"
                  ? "bg-muted-foreground/40 group-aria-[current]/line:bg-foreground/90"
                  : "bg-muted-foreground/20 group-aria-[current]/line:bg-foreground/50",
                index === pointed && "bg-muted-foreground/80",
              )}
            />
          </button>
        ))}
        {shown !== undefined && (
          <div
            aria-hidden
            className="glass-popup pointer-events-none absolute left-full w-80 rounded-lg p-3 text-sm text-popover-foreground shadow-lg/20 transition-opacity duration-(--fold-duration) motion-reduce:transition-none starting:opacity-0"
            // So the first one begins with its line, and the last one ends with it.
            style={{ top: `${part * 100}%`, transform: `translateY(${part * -100}%)` }}
          >
            <p className="truncate font-medium">{shown.text === "" ? "Message" : shown.text}</p>
            {shown.answer !== "" && <p className="mt-1 line-clamp-3 text-muted-foreground">{shown.answer}</p>}
          </div>
        )}
      </div>
    </div>
  );
}

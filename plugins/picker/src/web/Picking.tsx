import { useFork } from "@loft/plugin/client/effects";
import { useMessage } from "@loft/plugin/client/Message";
import { orTell, tell } from "@loft/plugin/client/tell";
import { Button } from "@loft/ui/button";
import { Spinner } from "@loft/ui/spinner";
import { cn } from "@loft/ui/utils";
import * as Effect from "effect/Effect";
import { useEffectEvent, useLayoutEffect, useRef, useState } from "react";

import { describe, nameOf } from "./describe.ts";
import { around, elementAt } from "./elementAt.ts";
import type { Point } from "./elementAt.ts";
import { makePlaces } from "./places.ts";
import type { Places } from "./places.ts";
import { OVERLAY } from "./shoot.ts";
import { spokenOf } from "./snapshot.ts";

/** What a page hears of a pointer. None of it gets to the app, so that a menu stays open and a button is not pressed. */
const POINTER = ["down", "up", "move", "over", "out", "enter", "leave"]
  .flatMap((name) => [`pointer${name}`, `mouse${name}`])
  .concat("click", "auxclick", "dblclick", "contextmenu", "touchstart", "touchmove", "touchend");

/** Between an element and its label, and between that and the edge of the window. */
const GAP = 4;
/** From there on down the pointer is where the note about it stands, which then goes to the top. */
const LOW = 0.75;

/** What the pointer is at, and how many elements further out the person has gone from there. */
interface Aim {
  readonly at: Element | undefined;
  readonly out: number;
}
const NOWHERE: Aim = { at: undefined, out: 0 };

const outOf = (element: Element | undefined, steps: number): Element | undefined =>
  element === undefined || steps === 0 ? element : outOf(around(element), steps - 1);

/** Keeps the frame around an element, and the label beside it, whatever moves. */
function place(element: Element, frame: HTMLElement, label: HTMLElement): void {
  const { left, top, bottom, width, height } = element.getBoundingClientRect();
  Object.assign(frame.style, { translate: `${left}px ${top}px`, width: `${width}px`, height: `${height}px` });
  const [wide, high] = [label.offsetWidth, label.offsetHeight];
  const above = top - high - GAP;
  const below = bottom + GAP;
  const y = above >= GAP ? above : below + high + GAP <= window.innerHeight ? below : Math.max(top, 0) + GAP;
  const x = Math.max(GAP, Math.min(left, window.innerWidth - wide - GAP));
  label.style.translate = `${x}px ${y}px`;
}

/** Lies over the whole page while a person chooses an element of it, and until that is in the message. */
export function Picking({ onEnd }: { readonly onEnd: () => void }) {
  const { attach } = useMessage();
  const [places, setPlaces] = useState<Places>();
  const [aim, setAim] = useState(NOWHERE);
  const [taken, setTaken] = useState<Element>();
  const [isLow, setIsLow] = useState(false);
  const pointer = useRef<Point>(undefined);
  const cancel = useRef<HTMLButtonElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const label = useRef<HTMLDivElement>(null);
  const target = taken ?? outOf(aim.at, aim.out);

  useFork(() => Effect.tap(makePlaces(), (made) => Effect.sync(() => setPlaces(made))), []);
  useFork(
    () =>
      taken &&
      places &&
      describe(taken, places).pipe(
        Effect.flatMap(attach),
        // The message may be on another page, or under the dialog that this is a part of.
        tell("Added to your message"),
        orTell("Couldn't add the element"),
        Effect.andThen(Effect.sync(onEnd)),
      ),
    [taken, places, attach, onEnd],
  );

  const look = (at: Point | undefined) => {
    pointer.current = at;
    setIsLow(at !== undefined && at.y > window.innerHeight * LOW);
    const found = at && elementAt(at);
    setAim((before) => (before.at === found ? before : { at: found, out: 0 }));
  };
  const point = useEffectEvent((event: Event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
    // Not every browser has a pointer in its clicks.
    if (!(event instanceof MouseEvent)) {
      return;
    }
    // A finger that is lifted presses nothing, as its touch has been taken away.
    const isTouch = event instanceof PointerEvent && event.pointerType === "touch";
    const isPress = event.type === (isTouch ? "pointerup" : "click");
    if (cancel.current !== null && event.composedPath().includes(cancel.current)) {
      if (isPress) {
        onEnd();
      }
      return;
    }
    if (taken !== undefined) {
      return;
    }
    if (event.type === "pointermove" || event.type === "pointerdown") {
      look({ x: event.clientX, y: event.clientY });
    }
    if (isPress) {
      setTaken(target);
    }
  });
  const press = useEffectEvent((event: KeyboardEvent) => {
    const act = {
      Escape: onEnd,
      Enter: () => {
        setTaken(target);
      },
      ArrowUp: () => {
        setAim(({ at, out }) => ({ at, out: outOf(at, out + 1) === undefined ? out : out + 1 }));
      },
      ArrowDown: () => {
        setAim(({ at, out }) => ({ at, out: Math.max(0, out - 1) }));
      },
    }[event.key];
    if (act !== undefined) {
      event.preventDefault();
      event.stopImmediatePropagation();
      act();
    }
  });
  const follow = useEffectEvent(() => {
    if (target?.isConnected === false && taken === undefined) {
      look(pointer.current);
    } else if (target !== undefined && frame.current !== null && label.current !== null) {
      place(target, frame.current, label.current);
    }
  });
  const scrolled = useEffectEvent(() => {
    look(pointer.current);
  });

  // Before anybody sees it: what is pressed under a page that looks covered would still be pressed.
  useLayoutEffect(() => {
    const over = new AbortController();
    const heard = { capture: true, passive: false, signal: over.signal };
    for (const name of POINTER) {
      window.addEventListener(name, (event) => point(event), heard);
    }
    window.addEventListener("keydown", (event) => press(event), heard);
    window.addEventListener("scroll", () => scrolled(), { ...heard, passive: true });
    let next = 0;
    const go = () => {
      follow();
      next = window.requestAnimationFrame(go);
    };
    go();
    return () => {
      over.abort();
      window.cancelAnimationFrame(next);
    };
  }, []);

  return (
    <div
      ref={(overlay) => overlay?.showPopover()}
      popover="manual"
      aria-label="Pick an element"
      className="pointer-events-none fixed inset-0 m-0 size-full max-h-none max-w-none overflow-hidden border-0 bg-transparent p-0 text-foreground"
      {...{ [OVERLAY]: "" }}
    >
      <style>{"* { cursor: crosshair !important; touch-action: none !important; }"}</style>
      {target !== undefined && (
        <>
          <div ref={frame} className="absolute top-0 left-0 bg-primary/12 outline-2 outline-primary" />
          <div
            ref={label}
            className="absolute top-0 left-0 flex h-6 max-w-96 items-center gap-1.5 rounded-md bg-primary px-2 text-xs whitespace-nowrap text-primary-foreground shadow-md"
          >
            {taken === undefined ? <Called element={target} places={places} /> : <Spinner size="xs" />}
            {taken !== undefined && "Adding to your message"}
          </div>
        </>
      )}
      <div
        className={cn(
          "absolute inset-x-0 mx-auto flex w-fit max-w-[calc(100%-2rem)] items-center gap-3 rounded-lg border border-border bg-popover py-1.5 ps-3 pe-1.5 text-sm text-popover-foreground shadow-lg",
          isLow ? "top-6" : "bottom-6",
        )}
      >
        <span className="pointer-coarse:hidden">
          Click what your message is about. ↑ and ↓ take more or less of it.
        </span>
        <span className="hidden pointer-coarse:inline">Tap what your message is about.</span>
        <Button ref={cancel} size="xs" variant="outline" className="pointer-events-auto">
          Cancel
        </Button>
      </div>
    </div>
  );
}

/** The name comes a moment later, as it is looked up in the files of the app. */
function Called({ element, places }: { readonly element: Element; readonly places: Places | undefined }) {
  const [found, setFound] = useState<{ readonly of: Element; readonly name: string | undefined }>();
  useFork(
    () =>
      places && nameOf(element, places).pipe(Effect.tap((name) => Effect.sync(() => setFound({ of: element, name })))),
    [element, places],
  );
  return (
    <>
      {found?.of === element && found.name !== undefined && <span className="font-medium">{found.name}</span>}
      <span className="truncate opacity-80">{spokenOf(element)}</span>
    </>
  );
}

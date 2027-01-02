import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { useGesture } from "@use-gesture/react";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  CopyIcon,
  DownloadIcon,
  ExternalLinkIcon,
  ImageOffIcon,
  MessageSquareTextIcon,
  MinusIcon,
  PlusIcon,
  XIcon,
} from "lucide-react";
import { useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode, Ref } from "react";

import { Button } from "#/base/button.tsx";
import { Choice } from "#/base/Choice.tsx";
import { BACKDROP, Dialog } from "#/base/dialog.tsx";
import { useDialogPresence } from "#/base/dialogs.tsx";
import { Slider } from "#/base/slider.tsx";
import { cn } from "#/base/utils.ts";
import { Comparison, Divider, sayShare, sizeOfBoth, WAYS } from "#/media/Comparison.tsx";
import type { Way } from "#/media/Comparison.tsx";
import { CONTROLS } from "#/media/controls.ts";
import type { Media } from "#/media/Media.tsx";
import { PictureView } from "#/media/PictureView.tsx";
import { VideoPlayer } from "#/media/VideoPlayer.tsx";
import type { PlayerHandle } from "#/media/VideoPlayer.tsx";
import { fitting, placed, STEP, zoomed } from "#/media/zoom.ts";
import type { Point, Size, View } from "#/media/zoom.ts";
import { motionOf } from "#/motion/foldMotion.ts";
import { Waiting } from "#/motion/Waiting.tsx";
import { isCalm } from "#/page/appearance.ts";
import { WhileHere } from "#/page/here.tsx";
import { isLineGood } from "#/page/line.ts";
import { onResize } from "#/page/onResize.ts";
import { copyPicture, savePicture } from "#/page/pictures.ts";
import { isAnythingFull } from "#/page/useFullscreen.ts";
import { useIsOneColumn } from "#/page/useIsPhone.ts";

/** Between one and the next, in pixels. */
const GAP = 24;
/** The part of the way, or the speed in pixels a millisecond, with which a finger means the next one. */
const FAR = 0.2;
const FAST = 0.5;
/** How far down a finger closes it, in pixels. */
const DOWN = 110;
/** Two presses within so many milliseconds are one of two. */
const TWICE = 300;

const NO_ROOM: Size = { width: 0, height: 0 };
const MIDDLE: Point = { x: 0, y: 0 };

interface MediaViewerProps {
  readonly all: ReadonlyArray<Media>;
  /** The ID of the one that was pressed. */
  readonly first: string;
  /** What had the focus. */
  readonly opener: HTMLElement | null;
  /** Where one is on the page below, if it is drawn there. */
  readonly elementOf: (id: string) => HTMLElement | undefined;
  readonly onClose: () => void;
}

/** What is seen of one on the page below, if a person could find it there. */
function thumbnailOf(element: HTMLElement | undefined): DOMRect | undefined {
  // What opens it may stand in the caption.
  const seen =
    element?.querySelector("img, video") ?? element?.closest("figure")?.querySelector("img, video") ?? undefined;
  const box = seen?.getBoundingClientRect();
  return box === undefined ||
    box.width === 0 ||
    box.bottom <= 0 ||
    box.top >= window.innerHeight ||
    seen?.checkVisibility({ visibilityProperty: true }) !== true
    ? undefined
    : box;
}

/** Goes from where a small one is to the large one, or back. */
function fly(large: HTMLElement | null, small: DOMRect | undefined, way: "in" | "out"): void {
  if (large === null || small === undefined || isCalm()) {
    return;
  }
  const box = large.getBoundingClientRect();
  if (box.width === 0 || box.height === 0) {
    return;
  }
  const scale = Math.max(small.width / box.width, small.height / box.height);
  const left = small.left + small.width / 2 - (box.left + box.width / 2);
  const top = small.top + small.height / 2 - (box.top + box.height / 2);
  const there = `translate(${left}px, ${top}px) scale(${scale})`;
  const { easing } = motionOf(large);
  large.animate(
    { transform: way === "in" ? [there, "none"] : ["none", there] },
    { duration: 200, easing, fill: way === "out" ? "forwards" : "none" },
  );
}

const isOnControls = (target: EventTarget | null): boolean =>
  target instanceof Element && target.closest(`[${CONTROLS}]`) !== null;

/** Pictures and videos over the page, one after the other. */
export function MediaViewer({ all, first, opener, elementOf, onClose }: MediaViewerProps) {
  const { open, onClosed } = useDialogPresence();
  const pages = useRef<HTMLDivElement>(null);
  return (
    <Dialog
      open={open}
      onOpenChange={() => {
        // Escape leaves the fullscreen of a video first.
        if (!isAnythingFull()) {
          onClose();
        }
      }}
      onOpenChangeComplete={(isOpen) => {
        if (!isOpen) {
          onClosed();
        }
      }}
    >
      <WhileHere>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Backdrop forceRender className={cn(BACKDROP, "media-veil")} data-slot="dialog-backdrop" />
          <DialogPrimitive.Popup
            data-slot="media-viewer"
            className="fixed inset-0 isolate z-50 outline-none transition-opacity duration-200 [-webkit-app-region:no-drag] data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none max-sm:top-(--phone-top,0px) max-sm:bottom-auto max-sm:h-(--phone-height,100%)"
            initialFocus={pages}
            finalFocus={() => (opener?.isConnected === true ? opener : true)}
          >
            <Pages ref={pages} all={all} first={first} elementOf={elementOf} onClose={onClose} />
          </DialogPrimitive.Popup>
        </DialogPrimitive.Portal>
      </WhileHere>
    </Dialog>
  );
}

interface Dragged extends Point {
  /** Down, it follows the finger and lets the page through; to the side, the next one comes. */
  readonly way: "side" | "down";
}

interface PagesProps extends Omit<MediaViewerProps, "opener"> {
  /** It has the focus from the beginning, and so all keys. */
  readonly ref: Ref<HTMLDivElement>;
}

function Pages({ ref, all, first, elementOf, onClose }: PagesProps) {
  const isPhone = useIsOneColumn();
  const stage = useRef<HTMLDivElement>(null);
  const footer = useRef<HTMLElement>(null);
  const large = useRef<HTMLDivElement>(null);
  const player = useRef<PlayerHandle>(null);
  const lastTap = useRef(0);

  const [at, setAt] = useState(first);
  const [room, setRoom] = useState(NO_ROOM);
  const [sizes, setSizes] = useState<ReadonlyMap<string, Size>>(new Map());
  /** As somebody has made it; without it, all of it is in sight. */
  const [chosen, setChosen] = useState<View>();
  const [isSmooth, setIsSmooth] = useState(false);
  const [dragged, setDragged] = useState<Dragged>();
  const [troubles, setTroubles] = useState<ReadonlyMap<string, string>>(new Map());

  const [chosenWay, setChosenWay] = useState<Way>();
  const [share, setShare] = useState(0.5);

  const sizeOf = ({ id, compared }: Media) => (compared === undefined ? sizes.get(id) : sizeOfBoth(compared.pair));
  const index = Math.max(
    0,
    all.findIndex(({ id }) => id === at),
  );
  const current = all[index];
  const size = current === undefined ? undefined : sizeOf(current);
  const isPicture = current?.kind === "picture" && !troubles.has(current.id);
  const fit = size === undefined ? { scale: 1, ...MIDDLE } : fitting(size, room);
  const view = chosen === undefined || size === undefined ? fit : placed(chosen, size, room);
  const isZoomed = view.scale > fit.scale * 1.01;

  useLayoutEffect(() => {
    const [element, foot] = [stage.current, footer.current];
    if (element === null || foot === null) {
      return undefined;
    }
    const look = () => {
      // What is zoomed goes on under the footer.
      setRoom({ width: element.clientWidth, height: element.clientHeight - foot.getBoundingClientRect().height });
    };
    look();
    return onResize([element, foot], look);
  }, []);

  const hasFlown = useRef(false);
  const isThere = room.width > 0 && (current?.kind === "video" || size !== undefined);
  useLayoutEffect(() => {
    if (isThere && !hasFlown.current) {
      hasFlown.current = true;
      fly(large.current, thumbnailOf(elementOf(first)), "in");
    }
  }, [isThere, elementOf, first]);

  const { open } = useDialogPresence();
  const flyBack = useEffectEvent(() => {
    fly(large.current, thumbnailOf(elementOf(at)), "out");
  });
  useLayoutEffect(() => {
    // However it was closed.
    if (!open) {
      flyBack();
    }
  }, [open]);

  const go = (to: number) => {
    const next = all[to];
    if (next !== undefined && next.id !== at) {
      setAt(next.id);
      setChosen(undefined);
      setIsSmooth(false);
    }
  };
  const zoom = (scale: number, from: Point = MIDDLE, { to = from, before = view, smooth = true } = {}) => {
    if (size !== undefined && isPicture) {
      const next = zoomed(before, scale, { picture: size, room, from, to });
      setIsSmooth(smooth);
      setChosen(next.scale <= fit.scale ? undefined : next);
    }
  };
  /** From the middle of the room, as views are. */
  const pointAt = (x: number, y: number): Point => {
    const { left = 0, top = 0 } = stage.current?.getBoundingClientRect() ?? {};
    return { x: x - left - room.width / 2, y: y - top - room.height / 2 };
  };
  const pressTwice = (from: Point) => {
    // What is in its own size already gets larger.
    zoom(isZoomed ? fit.scale : fit.scale < 1 ? 1 : 2, from);
  };

  useGesture(
    {
      onDrag: ({
        event,
        first: begins,
        last,
        tap,
        pinching,
        cancel,
        movement: [x, y],
        velocity: [fastX, fastY],
        memo,
      }) => {
        if (pinching === true || isOnControls(event.target)) {
          cancel();
          return undefined;
        }
        if (tap) {
          const isTwice = event.timeStamp - lastTap.current < TWICE;
          lastTap.current = isTwice ? 0 : event.timeStamp;
          if (isTwice && event instanceof PointerEvent) {
            pressTwice(pointAt(event.clientX, event.clientY));
          }
          return undefined;
        }
        if (isZoomed && isPicture) {
          const before: View = begins || memo === undefined ? view : memo;
          setIsSmooth(false);
          if (size !== undefined) {
            setChosen(placed({ scale: before.scale, x: before.x + x, y: before.y + y }, size, room));
          }
          return before;
        }
        if (!(event instanceof PointerEvent) || event.pointerType === "mouse") {
          return undefined;
        }
        const way = dragged?.way ?? (Math.abs(x) >= Math.abs(y) ? "side" : "down");
        if (!last) {
          setDragged({ way, x, y });
          return undefined;
        }
        setDragged(undefined);
        if (way === "down") {
          if (y > DOWN || (y > 0 && fastY > FAST)) {
            onClose();
          }
        } else if (Math.abs(x) > room.width * FAR || fastX > FAST) {
          go(index - Math.sign(x));
        }
        return undefined;
      },
      onPinch: ({ event, first: begins, origin: [x, y], movement: [times], memo }) => {
        if (event.cancelable) {
          event.preventDefault();
        }
        // One finger may have begun to swipe before the other came.
        setDragged(undefined);
        const to = pointAt(x, y);
        const start: { readonly before: View; readonly from: Point } =
          begins || memo === undefined ? { before: view, from: to } : memo;
        zoom(start.before.scale * times, start.from, { to, before: start.before, smooth: false });
        return start;
      },
      onWheel: ({ event, ctrlKey }) => {
        if (!ctrlKey && isPicture && !isOnControls(event.target)) {
          event.preventDefault();
          const by = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 16 : event.deltaY;
          zoom(view.scale * Math.exp(-by * 0.0025), pointAt(event.clientX, event.clientY), { smooth: false });
        }
      },
    },
    {
      target: stage,
      eventOptions: { passive: false },
      drag: { filterTaps: true },
      pinch: { enabled: isPicture },
    },
  );

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    const act = {
      ArrowLeft: () => go(index - 1),
      ArrowRight: () => go(index + 1),
      Home: () => go(0),
      End: () => go(all.length - 1),
      "+": () => zoom(view.scale * STEP),
      "=": () => zoom(view.scale * STEP),
      "-": () => zoom(view.scale / STEP),
      "0": () => zoom(fit.scale),
      "1": () => zoom(1),
      " ": () => player.current?.toggle(),
    }[event.key];
    const isOfButton = event.key === " " && event.target instanceof HTMLButtonElement;
    if (act !== undefined && !isOfButton) {
      event.preventDefault();
      act();
    }
  };

  if (current === undefined) {
    return null;
  }
  const { url, name, says = name, goTo, openTab, compared } = current;
  const way = chosenWay ?? compared?.way ?? "swipe";
  const leave = (act: () => void) => () => {
    onClose();
    act();
  };
  const comparing = compared !== undefined && isPicture && (
    <>
      {way === "overlay" && (
        <span className="w-32 px-1">
          <Slider
            aria-label="How much of the new one is seen"
            value={share}
            min={0}
            max={1}
            step={0.01}
            say={sayShare}
            onChange={setShare}
          />
        </span>
      )}
      <Choice
        label="Comparison"
        options={WAYS}
        value={way}
        onChange={(next) => {
          setChosenWay(next);
          compared.onWay(next);
        }}
      />
    </>
  );
  const actions = compared === undefined && (
    <>
      {goTo !== undefined && (
        <Act label="Go to message" onPress={leave(goTo)}>
          <MessageSquareTextIcon />
        </Act>
      )}
      {current.kind === "picture" && (
        <Act
          label="Copy image"
          onPress={() => {
            copyPicture(url);
          }}
        >
          <CopyIcon />
        </Act>
      )}
      <Act
        label="Download"
        onPress={() => {
          (current.download ?? (() => savePicture({ url, name })))();
        }}
      >
        <DownloadIcon />
      </Act>
      {openTab !== undefined && (
        <Act label="Open in a tab" onPress={leave(openTab)}>
          <ExternalLinkIcon />
        </Act>
      )}
    </>
  );
  const isNear = isLineGood() ? 1 : 0;
  /** How much of the page is seen through as a finger pulls it down. */
  const pulled = dragged?.way === "down" ? Math.max(0, dragged.y) : 0;

  return (
    <div
      ref={ref}
      role="presentation"
      tabIndex={-1}
      className="grid size-full outline-none relative grid-rows-[auto_minmax(0,1fr)] select-none"
      style={{ opacity: 1 - Math.min(0.6, pulled / 500) }}
      onKeyDown={onKeyDown}
    >
      <header className="flex min-h-12 items-center gap-1 ps-4 pe-2 pt-[max(var(--title-bar-height,0px),var(--safe-top,0px))] text-sm">
        <DialogPrimitive.Title className="min-w-0 truncate font-medium">{says}</DialogPrimitive.Title>
        <span aria-live="polite" className="shrink-0 ps-2 text-muted-foreground tabular-nums">
          {all.length > 1 && (
            <>
              <span className="sr-only">{says}, </span>
              {index + 1} of {all.length}
            </>
          )}
        </span>
        <span className="flex-1" />
        {!isPhone && actions}
        <DialogPrimitive.Close
          aria-label="Close"
          className="closes-left:order-first closes-left:me-2"
          render={<Button size="icon" variant="ghost" />}
        >
          <XIcon />
        </DialogPrimitive.Close>
      </header>

      {/* oxlint-disable-next-line jsx-a11y/no-static-element-interactions, jsx-a11y/click-events-have-key-events -- Escape does the same */}
      <div
        ref={stage}
        className={cn(
          "relative touch-none overflow-clip",
          isPicture && (isZoomed ? "cursor-grab active:cursor-grabbing" : "cursor-zoom-in"),
        )}
        onClick={({ target, currentTarget, detail, nativeEvent }) => {
          const isMouse = nativeEvent instanceof PointerEvent && nativeEvent.pointerType === "mouse";
          const isBeside = target === currentTarget || (target instanceof HTMLElement && "slide" in target.dataset);
          if (isBeside && isMouse && detail === 1 && !isZoomed) {
            onClose();
          }
        }}
      >
        {all.map((one, place) => {
          const away = place - index;
          if (Math.abs(away) > isNear) {
            return null;
          }
          const isCurrent = away === 0;
          const words = troubles.get(one.id);
          const fail = () => {
            setTroubles((before) => new Map(before).set(one.id, before.get(one.id) ?? "This can't be shown."));
            one.why?.((said) => {
              setTroubles((before) => new Map(before).set(one.id, said));
            });
          };
          return (
            <div
              key={one.id}
              data-slide=""
              inert={!isCurrent}
              className={cn(
                "absolute inset-0",
                dragged === undefined && "transition-transform duration-250 ease-out motion-reduce:transition-none",
              )}
              style={{
                transform: `translate(${away * (room.width + GAP) + (dragged?.way === "side" ? dragged.x : 0)}px, ${isCurrent ? pulled : 0}px)`,
              }}
            >
              {words !== undefined ? (
                <div
                  className="grid w-full place-content-center justify-items-center gap-3 p-8 text-center text-sm text-muted-foreground"
                  style={{ height: room.height }}
                >
                  <ImageOffIcon className="size-8 opacity-60" />
                  <p className="max-w-80 wrap-anywhere">{words}</p>
                </div>
              ) : one.kind === "video" ? (
                <div
                  ref={isCurrent ? large : undefined}
                  className="size-full"
                  // On a phone the footer has buttons, and else it is the place of the controls.
                  style={isPhone ? { height: room.height } : undefined}
                >
                  <VideoPlayer
                    ref={isCurrent ? player : null}
                    src={one.url}
                    name={one.says ?? one.name}
                    isLarge
                    isSeen={isCurrent}
                    download={one.download}
                    onError={fail}
                  />
                </div>
              ) : (
                <>
                  {sizeOf(one) === undefined && <Waiting className="wait size-full" />}
                  <PictureView
                    url={one.url}
                    name={one.name}
                    says={one.says ?? one.name}
                    size={sizeOf(one)}
                    room={room}
                    view={isCurrent ? view : fitting(sizeOf(one) ?? room, room)}
                    isCurrent={isCurrent}
                    isSmooth={isCurrent && isSmooth}
                    picture={isCurrent ? large : undefined}
                    onSize={(found) => {
                      setSizes((before) => new Map(before).set(one.id, found));
                    }}
                    onError={fail}
                  >
                    {one.compared === undefined ? undefined : (
                      <>
                        <Comparison pair={one.compared.pair} way={way} share={share} onError={fail} />
                        {way === "swipe" && <Divider share={share} onShare={setShare} />}
                      </>
                    )}
                  </PictureView>
                </>
              )}
            </div>
          );
        })}
        {!isPhone && index > 0 && (
          <Beside label="Previous" className="start-4" onPress={() => go(index - 1)}>
            <ChevronLeftIcon />
          </Beside>
        )}
        {!isPhone && index < all.length - 1 && (
          <Beside label="Next" className="end-4" onPress={() => go(index + 1)}>
            <ChevronRightIcon />
          </Beside>
        )}
      </div>

      <footer
        ref={footer}
        className="pointer-events-none absolute inset-x-0 bottom-0 flex min-h-14 items-center justify-center pb-(--safe-bottom,0px) text-sm *:pointer-events-auto"
      >
        {isPhone ? (
          <div className="flex w-full items-center justify-evenly">
            {actions}
            {comparing}
          </div>
        ) : (
          isPicture && (
            <div className="glass-popup flex h-10 items-center gap-1 rounded-lg px-1">
              {comparing}
              <Act label="Zoom out" keys="-" onPress={() => zoom(view.scale / STEP)}>
                <MinusIcon />
              </Act>
              <span className="w-12 text-center text-muted-foreground tabular-nums">
                {Math.round(view.scale * 100)}%
              </span>
              <Act label="Zoom in" keys="+" onPress={() => zoom(view.scale * STEP)}>
                <PlusIcon />
              </Act>
              <Button size="sm" variant="ghost-muted" title="Fit (0)" onClick={() => zoom(fit.scale)}>
                Fit
              </Button>
              <Button size="sm" variant="ghost-muted" title="Actual size (1)" onClick={() => zoom(1)}>
                Actual size
              </Button>
            </div>
          )
        )}
      </footer>
    </div>
  );
}

interface ActProps {
  readonly label: string;
  readonly keys?: string;
  readonly className?: string;
  readonly onPress: () => void;
  readonly children: ReactNode;
}

const Act = ({ label, keys, onPress, children }: ActProps) => (
  <Button
    size="icon"
    variant="ghost-muted"
    aria-label={label}
    title={keys === undefined ? label : `${label} (${keys})`}
    onClick={onPress}
  >
    {children}
  </Button>
);

const Beside = ({ label, className, onPress, children }: ActProps) => (
  <Button
    size="icon"
    variant="glass"
    aria-label={label}
    title={label}
    className={cn("absolute top-1/2 -translate-y-1/2 rounded-full", className)}
    onClick={onPress}
  >
    {children}
  </Button>
);

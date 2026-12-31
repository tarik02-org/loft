import {
  closestCenter,
  defaultDropAnimationSideEffects,
  DndContext,
  DragOverlay,
  MeasuringStrategy,
  MouseSensor,
  pointerWithin,
  TouchSensor,
  useDndContext,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import type { ClientRect, CollisionDetection, DropAnimationSideEffects, Modifier } from "@dnd-kit/core";
import { SortableContext, useSortable } from "@dnd-kit/sortable";
import type { SortingStrategy } from "@dnd-kit/sortable";
import type { Target } from "@loft/domain/Glance";
import { useCalm } from "#/page/appearance.ts";
import { cn } from "#/base/utils.ts";
import { motionOf } from "#/motion/foldMotion.ts";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, DragEvent, PointerEvent, ReactNode, RefObject } from "react";
import { createPortal } from "react-dom";

import { copyOf } from "#/motion/flight.ts";

// Whatever a person puts in order moves at once: its empty place goes where it would land, and a copy of it flies with
// the pointer. Nothing else shows where it will go.

/** What begins a drag: a click is still a click, and on a touch screen one still scrolls. */
export function useDragSensors(isByFinger = true) {
  const mouse = useSensor(MouseSensor, { activationConstraint: { distance: 6 } });
  const finger = useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } });
  return useSensors(mouse, isByFinger ? finger : null);
}

/** None without a page either, where lists are drawn to text. */
function useMotion() {
  const isCalm = useCalm();
  return typeof document === "undefined" || isCalm ? null : motionOf(document.documentElement);
}

/** How a copy looks that flies: most rows have no ground of their own. */
const FLIES = "rounded-(--control-radius) bg-popover text-popover-foreground shadow-lg ring-1 ring-border";

/** A picture of what is dragged, as it was when that began: a second one of its own would ask and count again. */
function Picture({
  of,
  isSheer,
  isAside,
}: {
  readonly of: HTMLElement | null;
  readonly isSheer: boolean;
  readonly isAside: boolean;
}) {
  const [picture] = useState(() => {
    const copy = of === null ? undefined : copyOf(of);
    if (copy !== undefined) {
      Object.assign(copy.style, { opacity: "", transform: "", transition: "" });
    }
    return copy;
  });
  const frame = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (picture !== undefined) {
      frame.current?.replaceChildren(picture);
    }
  }, [picture]);
  return (
    <div
      ref={frame}
      aria-hidden
      className={cn(
        "cursor-grabbing transition-[translate] duration-100 motion-reduce:transition-none",
        FLIES,
        isSheer && "opacity-50",
        isAside && "translate-x-8 translate-y-4/5",
      )}
    />
  );
}

const hide = defaultDropAnimationSideEffects({ styles: { active: { opacity: "0" } } });
/** What else goes with a row is seen while that is still on its way. */
const hideHandle: DropAnimationSideEffects = (landing) => {
  const { active, draggableNodes } = landing;
  const node = draggableNodes.get(active.id)?.activatorNode.current ?? active.node;
  return hide({ ...landing, active: { ...active, node } });
};

interface FlyingProps {
  readonly modifiers?: ReadonlyArray<Modifier>;
  /** Whether only what it is taken by flies, and not all that goes with that. */
  readonly isHandleAlone?: boolean;
  /** Whether something else takes it where it is: then it does not go back to its place. */
  readonly isTaken?: boolean;
  /** Whether what is under it is to be seen: where in a text it would go. */
  readonly isSheer?: boolean;
  /** Whether it goes into the row under it, which has to be read then. */
  readonly isAside?: boolean;
}

/** What is dragged, with the pointer, and on its way to its place once it is let go of. Within a `DndContext`. */
export function Flying({
  modifiers,
  isHandleAlone = false,
  isTaken = false,
  isSheer = false,
  isAside = false,
}: FlyingProps) {
  const { active, activeNode, draggableNodes } = useDndContext();
  const motion = useMotion();
  // From the first drag on: after it, the last one may still be on its way.
  const [isNeeded, setIsNeeded] = useState(false);
  if (active !== null && !isNeeded) {
    setIsNeeded(true);
  }
  if (!isNeeded) {
    return null;
  }
  const handle = isHandleAlone && active !== null ? draggableNodes.get(active.id)?.activatorNode.current : undefined;
  const landing = motion !== null && isHandleAlone ? { ...motion, sideEffects: hideHandle } : motion;
  return createPortal(
    <DragOverlay
      dropAnimation={isTaken ? null : landing}
      zIndex={140}
      modifiers={modifiers === undefined ? [] : [...modifiers]}
    >
      {active === null ? null : (
        <Picture key={active.id} of={handle ?? activeNode} isSheer={isSheer} isAside={isAside} />
      )}
    </DragOverlay>,
    document.body,
  );
}

const bottom = ({ top, height }: ClientRect) => top + height;
const isSeen = (rect: ClientRect | undefined): rect is ClientRect => rect !== undefined && rect.height > 0;

const by = (y: number) => ({ x: 0, y, scaleX: 1, scaleY: 1 });

/** One below the other, of any height. Those that are not seen now take no room. */
export const inAColumn: SortingStrategy = ({ rects, activeIndex, overIndex, index }) => {
  const [active, over] = [rects[activeIndex], rects[overIndex]];
  if (!isSeen(active) || !isSeen(over) || activeIndex === overIndex) {
    return null;
  }
  const isDown = overIndex > activeIndex;
  if (index === activeIndex) {
    return by(isDown ? bottom(over) - bottom(active) : over.top - active.top);
  }
  if (isDown ? index < activeIndex || index > overIndex : index > activeIndex || index < overIndex) {
    return null;
  }
  const next = isDown ? rects.slice(activeIndex + 1).find(isSeen) : rects.slice(0, activeIndex).findLast(isSeen);
  const gap = next === undefined ? 0 : isDown ? next.top - bottom(active) : active.top - bottom(next);
  return by((active.height + gap) * (isDown ? -1 : 1));
};

/** An order as a person has put it, until who keeps it says so too: it would go back for a moment. */
export function usePutOrder<Id extends string>(ids: ReadonlyArray<Id>) {
  const [last, setLast] = useState<{ readonly ids: ReadonlyArray<Id>; readonly before: string }>();
  const before = ids.join("\n");
  if (last !== undefined && last.before !== before) {
    setLast(undefined);
  }
  return {
    shown: last?.before === before ? last.ids : ids,
    put: (next: ReadonlyArray<Id>) => {
      setLast(next.join("\n") === before ? undefined : { ids: next, before });
    },
  };
}

const nearest: CollisionDetection = (options) =>
  closestCenter({
    ...options,
    droppableContainers: options.droppableContainers.filter(({ id }) => isSeen(options.droppableRects.get(id))),
  });

/** Whether the pointer is farther from an element than what is dragged is high. */
function isAway({ pointerCoordinates: at, collisionRect }: Parameters<CollisionDetection>[0], area: Element): boolean {
  const rect = area.getBoundingClientRect();
  const most = collisionRect.height;
  return (
    at !== null &&
    (at.x < rect.left - most || at.x > rect.right + most || at.y < rect.top - most || at.y > rect.bottom + most)
  );
}

const upAndDown: Modifier = ({ transform }) => ({ ...transform, x: 0 });

const nothing = () => undefined;
/** The library would tell a screen reader the IDs. */
const UNSAID = {
  announcements: { onDragStart: nothing, onDragOver: nothing, onDragEnd: nothing, onDragCancel: nothing },
};

interface SortableListProps<Item> {
  readonly items: ReadonlyArray<Item>;
  readonly idOf: (item: Item) => string;
  readonly onMove: (id: string, target: Target) => void;
  /** It is let go of, or was given up. */
  readonly onEnd?: () => void;
  /** Whether a finger drags them too. It should not where one that is held down opens a menu. */
  readonly isByFinger?: boolean;
  /** What they are in, if nothing is to move once one is taken out of that. */
  readonly within?: RefObject<Element | null>;
  /** Draws them in the order it is given, each made with `useSorted`. */
  readonly children: (items: ReadonlyArray<Item>) => ReactNode;
}

/** Things one below the other, which a person puts in another order. */
export function SortableList<Item>({
  items,
  idOf,
  onMove,
  onEnd,
  isByFinger = true,
  within,
  children,
}: SortableListProps<Item>) {
  const { shown, put } = usePutOrder(items.map(idOf));
  return (
    <DndContext
      accessibility={UNSAID}
      sensors={useDragSensors(isByFinger)}
      collisionDetection={(options) => {
        const area = within?.current ?? null;
        return area !== null && isAway(options, area) ? [] : nearest(options);
      }}
      onDragCancel={() => {
        onEnd?.();
      }}
      onDragEnd={({ active, over }) => {
        onEnd?.();
        const [from, to] = [shown.indexOf(String(active.id)), over === null ? -1 : shown.indexOf(String(over.id))];
        const [id, target] = [shown[from], shown[to]];
        if (id !== undefined && target !== undefined && id !== target) {
          put(shown.toSpliced(from, 1).toSpliced(to, 0, id));
          onMove(id, { id: target, after: from < to });
        }
      }}
    >
      <SortableContext items={[...shown]} strategy={inAColumn}>
        {children(shown.flatMap((id) => items.filter((item) => idOf(item) === id)))}
      </SortableContext>
      <Flying modifiers={[upAndDown]} />
    </DndContext>
  );
}

interface DragBetweenProps {
  /** What is dragged, and the place that it was last over: what is drawn has it there then. Nothing before it is over one. */
  readonly onOver: (id: string, place: string | undefined) => void;
  /** It is let go of, or was given up. */
  readonly onEnd: (isDropped: boolean) => void;
  readonly children: ReactNode;
}

/** Things in places, between which a person drags them. The order within one is not theirs. */
export function DragBetween({ onOver, onEnd, children }: DragBetweenProps) {
  return (
    <DndContext
      sensors={useDragSensors()}
      measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
      collisionDetection={pointerWithin}
      onDragStart={({ active }) => {
        onOver(String(active.id), undefined);
      }}
      onDragOver={({ active, over }) => {
        // Between two it stays where it was: the places move as it goes, and it would come and go.
        if (over !== null) {
          onOver(String(active.id), String(over.id));
        }
      }}
      onDragCancel={() => {
        onEnd(false);
      }}
      onDragEnd={() => {
        onEnd(true);
      }}
    >
      {children}
      <Flying />
    </DndContext>
  );
}

/** Makes something a place of `DragBetween`. */
export const useDropPlace = (id: string) => useDroppable({ id }).setNodeRef;

/** Makes something one of those that are dragged between places, by all of it. */
export function useDraggedBetween(id: string) {
  const { setNodeRef, listeners, isDragging } = useDraggable({ id });
  return { setItem: setNodeRef, listeners, style: { opacity: isDragging ? 0 : undefined } satisfies CSSProperties };
}

/** Within a list, has what is dragged know where these are each time `key` is another one: some have come or gone then. */
export function useFoundAgain(ids: ReadonlyArray<string>, key: string): void {
  const context = useDndContext();
  const last = useRef(key);
  useEffect(() => {
    if (last.current !== key) {
      last.current = key;
      context.measureDroppableContainers([...ids]);
    }
  });
}

/** Makes something one of those in order. */
export function useSorted(id: string) {
  const { setNodeRef, setActivatorNodeRef, listeners, isDragging, isOver, transform, transition } = useSortable({
    id,
    transition: useMotion(),
  });
  const style: CSSProperties = {
    transform: transform === null ? undefined : `translate3d(0, ${transform.y}px, 0)`,
    transition,
    opacity: isDragging ? 0 : undefined,
  };
  return {
    /** For all of it, with the style. */
    setItem: setNodeRef,
    style,
    /** For what it is taken by. */
    setHandle: setActivatorNodeRef,
    listeners,
    /** Whether what is dragged would come to its place. */
    isOver,
  };
}

/** Has the browser draw the drag of a row with such a copy, which it takes once and which has to be on the page then. */
function drawDrag(transfer: DataTransfer, row: HTMLElement): void {
  const copy = copyOf(row);
  copy.className = cn(row.className, FLIES);
  copy.style.width = `${row.offsetWidth}px`;
  // Below the pointer, or it would lie over the line in the text that shows where it goes. Chromium knows no such place.
  const picture = document.createElement("div");
  picture.className = "fixed -top-[100vh] left-0 pt-3";
  picture.append(copy);
  document.body.append(picture);
  transfer.setDragImage(picture, 16, 0);
  window.requestAnimationFrame(() => {
    picture.remove();
  });
}

/** Gives a drag what a row is. */
export type CarryRow = (transfer: DataTransfer) => void;

/**
 * Lets a row be dragged into something else, as the browser drags: `@loft/plugin/kit/carried` says what a message takes.
 * With a finger it is not: held down, it opens the menu of the row.
 */
export function useCarriedRow(onCarry: CarryRow | undefined) {
  const pointer = useRef("");
  return onCarry === undefined
    ? {}
    : {
        draggable: true,
        onPointerDownCapture: ({ pointerType }: PointerEvent) => {
          pointer.current = pointerType;
        },
        onDragStart: (event: DragEvent<HTMLElement>) => {
          if (pointer.current === "touch") {
            event.preventDefault();
            return;
          }
          onCarry(event.dataTransfer);
          drawDrag(event.dataTransfer, event.currentTarget);
        },
      };
}

/** Whether something is dragged out of an element, for what lies over the place where that may go. */
export function useDraggedOut() {
  const [isDraggedOut, setIsDraggedOut] = useState(false);
  useEffect(() => {
    if (!isDraggedOut) {
      return undefined;
    }
    const ended = new AbortController();
    const options = { capture: true, signal: ended.signal };
    const end = () => {
      setIsDraggedOut(false);
    };
    document.addEventListener("dragend", end, options);
    document.addEventListener("drop", end, options);
    // The end is not told where what was dragged is gone. Firefox tells of the pointer once more as it begins.
    document.addEventListener(
      "pointermove",
      ({ buttons }) => {
        if (buttons === 0) {
          end();
        }
      },
      options,
    );
    return () => {
      ended.abort();
    };
  }, [isDraggedOut]);
  return {
    isDraggedOut,
    onDragStart: (event: DragEvent) => {
      setIsDraggedOut(!event.defaultPrevented);
    },
  };
}

/** How long the page may take to draw what was moved, in milliseconds. */
const LONGEST_MOVE = 1000;

/** Keeps the focus on a handle that moves with the keyboard: it is lost where the page takes the element out for that. */
export function useKeptFocus() {
  const handle = useRef<HTMLButtonElement>(null);
  const setKept = (element: HTMLButtonElement | null) => {
    handle.current = element;
  };
  const until = useRef(0);
  useLayoutEffect(() => {
    if (performance.now() < until.current && document.activeElement !== handle.current) {
      handle.current?.focus();
    }
  });
  return {
    setKept,
    /** To be called as it is moved. */
    keepFocus: () => {
      until.current = performance.now() + LONGEST_MOVE;
    },
  };
}

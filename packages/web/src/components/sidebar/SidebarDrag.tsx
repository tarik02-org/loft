import { showFailure } from "@loft/ui/toasts";
import { DndContext, MeasuringStrategy, useDraggable, useDroppable } from "@dnd-kit/core";
import type { CollisionDetection, DragMoveEvent, DragOverEvent, DragStartEvent } from "@dnd-kit/core";
import { SortableContext } from "@dnd-kit/sortable";
import { mentionOfRow } from "@loft/client/message/mentionable";
import { branchNow, knownNow } from "@loft/client/queries/together";
import { ProjectId } from "@loft/domain/Project";
import type { Project } from "@loft/domain/Project";
import { Fold } from "@loft/ui/Fold";
import { slides } from "@loft/ui/Slides";
import * as Schema from "effect/Schema";
import { createContext, useContext, useRef, useState } from "react";
import type { ReactNode, Ref, RefObject } from "react";

import {
  aimedAt,
  afterFold,
  FIRST,
  goesInto,
  into,
  OUT,
  PINNED,
  placeUnder,
  THREADS,
} from "#/components/sidebar/dropPlaces.ts";
import { makeCarrier } from "#/components/sidebar/intoMessage.ts";
import { useGrouping } from "#/components/sidebar/useGrouping.ts";
import { useHeld } from "#/components/sidebar/useHeld.ts";
import { useArrangePins } from "@loft/client/queries/projects";
import { Flying, inAColumn, useDragSensors, usePutOrder, useSorted } from "@loft/ui/dragging";
import { withPinAt } from "@loft/client/projects/pins";
import type { PinTarget } from "@loft/client/projects/pins";
import { cn } from "@loft/ui/utils";

// Dragging in the sidebar arranges pinned projects: between them pins at that place, off them unpins. The sidebar is drawn
// as it would be then, so the empty place is where the project will land. Onto another one it goes inside of that, which is
// lit meanwhile (`dropPlaces.ts`). Out of the sidebar, a row goes into a message. Its row alone is dragged: what is under it
// folds until that ends.

type Id = ProjectId;
const isId = Schema.is(ProjectId);

/** The pinned ones as they are, or as they would be if what is dragged were let go of now. */
export function usePins(pins: ReadonlyArray<Id>) {
  const { shown, put } = usePutOrder(pins);
  return { pins, shown, show: put };
}

/** What something that is dragged goes into. */
const LIT = "bg-primary/10 ring-2 ring-primary ring-inset";

/** On what a row is taken by. */
const HANDLE = { "data-drag-handle": "" };

interface Dragged {
  readonly id: string;
  /** Threads within a project are only for messages. */
  readonly project: Project | undefined;
  /** Where its row was. */
  readonly home: DOMRect | undefined;
  /** Whether the pointer was out of that. */
  readonly hasLeft: boolean;
  readonly seenTo: number | undefined;
}

/** Whether the first pinned one would come to where somebody is in the list, and not only to its beginning. */
const ComesInSightContext = createContext(false);

/** Where a project that is dragged would go, beside the order; none of it at rest, so that no row is drawn for it then. */
interface Grouping {
  readonly dragged: Id | undefined;
  readonly folding?: RefObject<HTMLDivElement | null>;
  readonly aimed: string | undefined;
  /**
   * How far down the list was in sight as the drag began. It stays as long as that: with less in it, the browser would
   * scroll it back, and the row would be gone from under the pointer.
   */
  readonly seenTo: number | undefined;
}
const AT_REST: Grouping = { dragged: undefined, aimed: undefined, seenTo: undefined };
const GroupingContext = createContext(AT_REST);

interface DragAreaProps extends ReturnType<typeof usePins> {
  /** The pinned ones that are drawn: another zone may have more. */
  readonly inSight: ReadonlyArray<Id>;
  /** What scrolls, with the rows. It is among the `children`. */
  readonly list: RefObject<HTMLElement | null>;
  readonly children: ReactNode;
}

export function DragArea({ pins, shown, show, inSight, list, children }: DragAreaProps) {
  const arrange = useArrangePins();
  const group = useGrouping();
  const folding = useRef<HTMLDivElement>(null);
  const [dragged, setDragged] = useState<Dragged>();
  const [aimed, setAimed] = useState<string>();
  const [isBeside, setIsBeside] = useState(false);
  const [isTaken, setIsTaken] = useState(false);
  const pointer = useRef<{ readonly x: number; readonly y: number }>(null);
  const carrier = useRef<ReturnType<typeof makeCarrier>>(undefined);
  const last = useRef<{ readonly over?: string; readonly drawnAt?: string }>({});
  /** Where it would come among the pinned ones. */
  const pin = useRef<PinTarget<Id>>(undefined);
  const project = dragged?.project;
  /** The section comes with it and goes with it, so what counts as pinned is a place that does neither. */
  const isAlone = project !== undefined && inSight.every((id) => id === project.id);

  const detect: CollisionDetection = (options) => {
    pointer.current = options.pointerCoordinates;
    // The place may lie over the very row that is dragged, and nothing changes before that has gone anywhere.
    if (project === undefined || (isAlone && dragged?.hasLeft !== true)) {
      return [];
    }
    const { projects } = knownNow();
    const found = placeUnder(options, {
      project,
      projects,
      pins: inSight,
      folding: folding.current,
      isAlone,
      last: last.current.over,
      drawnAt: last.current.drawnAt,
    });
    pin.current = found.pin;
    return found.collisions;
  };
  const onDragStart = ({ active, activatorEvent: { target } }: DragStartEvent) => {
    const branch = isId(active.id) ? branchNow(active.id) : undefined;
    const handle = target instanceof Element ? target.closest("[data-drag-handle]") : null;
    carrier.current = branch && makeCarrier(mentionOfRow(branch));
    setIsBeside(false);
    setIsTaken(false);
    last.current = {};
    setDragged({
      id: String(active.id),
      project: branch?.project,
      home: handle?.getBoundingClientRect(),
      hasLeft: false,
      seenTo: list.current === null ? undefined : list.current.scrollTop + list.current.clientHeight,
    });
  };
  const onDragMove = ({ collisions }: DragMoveEvent) => {
    setAimed(aimedAt(collisions));
    const at = pointer.current;
    if (at === null || dragged?.home === undefined) {
      return;
    }
    const { left, right, top, bottom } = dragged.home;
    const isOut = at.x < left || at.x > right;
    setIsBeside(isOut);
    if (!dragged.hasLeft && (isOut || at.y < top || at.y > bottom)) {
      setDragged({ ...dragged, hasLeft: true });
    }
    carrier.current?.moveTo(at);
  };
  const onDragOver = ({ active: { id }, over, collisions }: DragOverEvent) => {
    // The place may be another one before the pointer moves on.
    setAimed(aimedAt(collisions));
    last.current = over === null ? {} : { over: String(over.id), drawnAt: String(over.id) };
    if (!isId(id)) {
      return;
    }
    if (over === null) {
      show(pins);
    } else if (over.id === THREADS) {
      show(shown.filter((one) => one !== id));
    } else if (!shown.includes(id)) {
      last.current = { over: String(over.id), drawnAt: id };
      show(withPinAt(shown, id, pin.current ?? "end"));
    }
  };
  const goInside = (going: Project, place: string) => {
    const { projects } = knownNow();
    const named = (id: Id | null | undefined) => projects.find((one) => one.id === id);
    show(pins);
    group({ project: going, from: named(going.parentId), to: named(goesInto(place)), pins });
  };
  return (
    <DndContext
      sensors={useDragSensors()}
      autoScroll={{
        // Else a long list scrolls by what comes into the pinned section, which hides it.
        layoutShiftCompensation: false,
        // It would scroll for whoever is at the same height elsewhere on the page.
        enabled: !isBeside,
      }}
      measuring={{
        droppable: {
          strategy: MeasuringStrategy.Always,
          measure: (node) => afterFold(node, list.current?.contains(node) ? folding.current : null, true),
        },
      }}
      collisionDetection={detect}
      onDragStart={onDragStart}
      onDragMove={onDragMove}
      onDragOver={onDragOver}
      onDragCancel={() => {
        if (pointer.current !== null) {
          carrier.current?.leave(pointer.current);
        }
        setDragged(undefined);
        setAimed(undefined);
        show(pins);
      }}
      onDragEnd={({ active: { id }, over }) => {
        const isInMessage = pointer.current !== null && carrier.current?.letGo(pointer.current) === true;
        setIsTaken(isInMessage || aimed !== undefined);
        setDragged(undefined);
        setAimed(undefined);
        // What was lit as it was let go of is what counts.
        if (project !== undefined && aimed !== undefined) {
          goInside(project, aimed);
          return;
        }
        if (over === null || !isId(id)) {
          show(pins);
          return;
        }
        const target = isId(over.id) && shown.includes(over.id) ? over.id : id;
        const next = withPinAt(shown, id, { id: target, after: shown.indexOf(id) < shown.indexOf(target) });
        show(next);
        if (next.join("\n") !== pins.join("\n")) {
          arrange.mutateAsync(next).catch((error: unknown) => {
            show(pins);
            showFailure("Couldn't reorder the projects", error);
          });
        }
      }}
    >
      <GroupingContext
        value={project === undefined ? AT_REST : { dragged: project.id, aimed, folding, seenTo: dragged?.seenTo }}
      >
        <ComesInSightContext value={isAlone && !pins.some((id) => id === project.id)}>
          <div className="relative mt-3 flex min-h-0 flex-1 flex-col">
            {children}
            {isAlone && <FirstPlace isSeen={inSight.length === 0} />}
          </div>
        </ComesInSightContext>
      </GroupingContext>
      <Flying isHandleAlone isTaken={isTaken} isSheer={isBeside} isAside={aimed !== undefined && aimed !== OUT} />
    </DndContext>
  );
}

/** What the row of a pinned one is dragged with: all of it goes. */
interface PinnedRow extends Pick<ReturnType<typeof useSorted>, "setHandle" | "listeners"> {
  readonly id: Id;
}
const PinnedContext = createContext<PinnedRow | undefined>(undefined);

interface EntryProps {
  readonly children: ReactNode;
}

interface TakesProps {
  readonly id: Id;
  /** Hears that a project is held over it for a while. */
  readonly onHeld: (() => void) | undefined;
}

/** Over the row of a project while another one is dragged: where that would go inside, lit once it would. */
function Takes({ id, onHeld }: TakesProps) {
  const { aimed } = useContext(GroupingContext);
  const { setNodeRef } = useDroppable({ id: into(id), resizeObserverConfig: { disabled: true } });
  const isAimed = aimed === into(id);
  useHeld(isAimed, onHeld);
  return (
    <div
      ref={setNodeRef}
      aria-hidden
      data-takes-project={isAimed ? "now" : ""}
      className={cn("pointer-events-none absolute inset-0 rounded-(--control-radius)", isAimed && LIT)}
    />
  );
}

interface PinnedEntryProps extends EntryProps {
  readonly id: Id;
}
interface OpenEntryProps extends EntryProps {
  readonly id: string;
  /** Whether it is not dragged for now, as somebody selects words in it. */
  readonly isStill: boolean;
}

interface ProjectEntryProps extends OpenEntryProps, TakesProps {
  readonly id: Id;
}

/** The row of a project, which it is dragged by, and which others are dragged onto. */
export function DraggableEntry({ id, isStill, onHeld, children }: ProjectEntryProps) {
  const pinned = useContext(PinnedContext);
  const { dragged } = useContext(GroupingContext);
  const row = (
    <>
      {children}
      {dragged !== undefined && dragged !== id && <Takes id={id} onHeld={onHeld} />}
    </>
  );
  if (pinned?.id !== id) {
    return (
      <OpenEntry id={id} isStill={isStill}>
        {row}
      </OpenEntry>
    );
  }
  const { setHandle, listeners } = pinned;
  return (
    <div
      ref={setHandle}
      style={{ opacity: dragged === id ? 0 : undefined }}
      {...HANDLE}
      {...(isStill ? {} : listeners)}
      className="relative"
    >
      {row}
    </div>
  );
}

/** The rows below follow the fold, but their drop targets are there from the start. */
export function UnderEntry({ id, children }: PinnedEntryProps) {
  const { dragged, folding } = useContext(GroupingContext);
  return (
    <div ref={dragged === id ? folding : undefined}>
      <Fold open={dragged !== id}>{children}</Fold>
    </div>
  );
}

/** A row that is not in an order that somebody has given it. */
export function OpenEntry({ id, isStill, children }: OpenEntryProps) {
  const { setNodeRef, listeners, isDragging } = useDraggable({ id, disabled: isStill });
  return (
    <div
      ref={setNodeRef}
      {...HANDLE}
      {...listeners}
      className="relative"
      style={{ opacity: isDragging ? 0 : undefined }}
    >
      {children}
    </div>
  );
}

/** A pinned thread, with what is inside of it. */
export function PinnedEntry({ id, children }: PinnedEntryProps) {
  const { setItem, style, setHandle, listeners } = useSorted(id);
  const { dragged } = useContext(GroupingContext);
  return (
    <div ref={setItem} style={dragged === id ? undefined : style}>
      <PinnedContext value={{ id, setHandle, listeners }}>{children}</PinnedContext>
    </div>
  );
}

interface SectionProps {
  readonly title: string;
  readonly ref?: Ref<HTMLElement>;
  readonly children: ReactNode;
}

/** Some of the rows of the sidebar, under what they have in common. */
export const Section = ({ title, ref, children }: SectionProps) => (
  <section ref={ref} className="mt-2">
    <h2
      {...slides(`heading:${title}`)}
      className="flex h-6 items-center px-(--sidebar-row-content-inset) text-xs font-medium text-faint-foreground"
    >
      {title}
    </h2>
    {children}
  </section>
);

/** The section of pinned threads. */
export function PinnedPlace({ ids, children }: { readonly ids: ReadonlyArray<Id>; readonly children: ReactNode }) {
  const { setNodeRef } = useDroppable({
    id: PINNED,
    // What is below it moves as it grows, by a thread that begins to work.
    resizeObserverConfig: { updateMeasurementsFor: [PINNED, THREADS] },
  });
  const comesInSight = useContext(ComesInSightContext);
  if (ids.length === 0) {
    return null;
  }
  return (
    <div className={cn(comesInSight && "sticky top-0 z-1 flow-root bg-sidebar")}>
      <Section ref={setNodeRef} title="Pinned">
        <SortableContext items={[...ids]} strategy={inAColumn}>
          {children}
        </SortableContext>
      </Section>
    </div>
  );
}

/**
 * Where the first one is pinned: over the heading of what is in sight of the list, as high as that, so that a project can
 * be let go of on the first row. It takes no room and stays while the section is there.
 */
function FirstPlace({ isSeen }: { readonly isSeen: boolean }) {
  const { setNodeRef } = useDroppable({ id: FIRST });
  return (
    <div
      ref={setNodeRef}
      className={cn("pointer-events-none absolute inset-x-0 top-0 bg-sidebar px-2 pt-2", !isSeen && "invisible")}
    >
      <p className="flex h-6 items-center justify-center rounded-md border border-dashed text-xs text-sidebar-muted-foreground">
        Drop to pin
      </p>
    </div>
  );
}

/** The open ones. All of it is lit while what is dragged would leave what it is inside of. */
export function DropPlace({ id, children }: { readonly id: typeof THREADS; readonly children: ReactNode }) {
  const { setNodeRef } = useDroppable({ id });
  const { aimed, seenTo } = useContext(GroupingContext);
  const isLeft = aimed === OUT;
  return (
    <div ref={setNodeRef} data-takes-out={isLeft ? "now" : undefined} className={cn("rounded-md", isLeft && LIT)}>
      {children}
      {seenTo !== undefined && (
        <div aria-hidden className="pointer-events-none absolute top-0 w-px" style={{ height: seenTo }} />
      )}
    </div>
  );
}

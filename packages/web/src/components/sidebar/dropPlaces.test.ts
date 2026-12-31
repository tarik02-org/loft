import type { ClientRect, CollisionDetection, DroppableContainer } from "@dnd-kit/core";
import { withPinAt } from "@loft/client/projects/pins";
import { ProjectId } from "@loft/domain/Project";
import { projectOf } from "@loft/domain/testing/threads";
import { inAColumn } from "@loft/ui/dragging";
import { expect, it } from "vite-plus/test";

import { aimedAt, into, PINNED, placeUnder, THREADS } from "#/components/sidebar/dropPlaces.ts";

// One is dragged over two that are pinned, each row 40 high. Those that give way are seen in their new places at once, as
// with calm motion.

const HIGH = 40;
const [one, two, dragged] = [ProjectId.make("one"), ProjectId.make("two"), ProjectId.make("dragged")];
const projects = ["one", "two", "dragged"].map((id) => projectOf(id));

const rect = (top: number, height = HIGH): ClientRect => ({
  top,
  height,
  left: 0,
  width: 100,
  bottom: top + height,
  right: 100,
});
const placeAt = (id: string, seen: ClientRect) =>
  // SAFETY: only the ID and the place are asked for.
  ({
    id,
    node: {
      current: {
        getBoundingClientRect: () => seen,
        contains: (other: { seen?: unknown }) => other.seen === seen,
        seen,
      },
    },
  }) as unknown as DroppableContainer;

/** Lets the pointer rest there until nothing changes any more, and answers what is seen by then. */
function restAt(y: number, start: ReadonlyArray<ProjectId> = [one, two]) {
  let pins = start;
  let last: { over?: string; drawnAt?: string } = {};
  for (let step = 0; step < 10; step += 1) {
    const rects = pins.map((_id, index) => rect(index * HIGH));
    const [activeIndex, overIndex] = [pins.indexOf(dragged), pins.findIndex((id) => id === last.over)];
    const seen = rects.map((own, index) =>
      rect(own.top + (inAColumn({ rects, activeNodeRect: null, activeIndex, overIndex, index })?.y ?? 0)),
    );
    const section = rect(0, pins.length * HIGH);
    const list = rect(section.bottom, 400);
    const options = {
      pointerCoordinates: { x: 50, y },
      droppableRects: new Map<string, ClientRect>([
        [PINNED, section],
        [THREADS, list],
        ...pins.flatMap((id, index) => (rects[index] === undefined ? [] : [[id, rects[index]] as const])),
      ]),
      droppableContainers: [
        placeAt(PINNED, section),
        placeAt(THREADS, list),
        ...pins.flatMap((id, index) => {
          const at = seen[index];
          return at === undefined ? [] : [placeAt(id, at), ...(id === dragged ? [] : [placeAt(into(id), at)])];
        }),
      ],
      // SAFETY: what is dragged itself is not asked for.
    } as unknown as Parameters<CollisionDetection>[0];
    const { collisions, pin } = placeUnder(options, {
      project: projectOf("dragged"),
      projects,
      pins,
      isAlone: false,
      last: last.over,
      drawnAt: last.drawnAt,
    });
    const over = String(collisions[0]?.id);
    if (over === last.over || (over === "nowhere" && last.over === undefined)) {
      const target = pins.findIndex((id) => id === last.over);
      const drawn =
        target === -1 || activeIndex === -1 ? pins : pins.toSpliced(activeIndex, 1).toSpliced(target, 0, dragged);
      return { order: drawn.join(), into: aimedAt(collisions) };
    }
    last = { over, drawnAt: over };
    if (!pins.includes(dragged) && over !== THREADS && over !== "nowhere") {
      last = { over, drawnAt: dragged };
      pins = withPinAt(pins, dragged, pin ?? "end");
    }
  }
  return "goes back and forth";
}

it("puts it in order at the edges of rows and into them in the middle, and rests wherever the pointer does", () => {
  expect(restAt(3)).toEqual({ order: "dragged,one,two", into: undefined });
  expect(restAt(20)).toEqual({ order: "one,two", into: into(one) });
  expect(restAt(37)).toEqual({ order: "one,dragged,two", into: undefined });
  expect(restAt(43)).toEqual({ order: "one,dragged,two", into: undefined });
  expect(restAt(60)).toEqual({ order: "one,two", into: into(two) });
  expect(restAt(77)).toEqual({ order: "one,two,dragged", into: undefined });
  for (const start of [
    [one, two],
    [dragged, one, two],
    [one, dragged, two],
    [one, two, dragged],
  ]) {
    for (let y = 1; y < start.length * HIGH; y += 1) {
      expect(restAt(y, start)).not.toBe("goes back and forth");
    }
  }
});

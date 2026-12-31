import { USUAL_LOOK } from "@loft/domain/ThreadView";
import { CallId } from "@loft/domain/CallId";
import { describe, expect, it } from "vite-plus/test";

import { placeBeside } from "@loft/ui/placeBeside";
import { anchorOf, sourceOf } from "@loft/client/thread/find";
import { turnOf, itemAt } from "@loft/client/testing/turns";

const box = (left: number, top: number, width: number, height = 20) => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
});
const within = box(0, 100, 800, 500);
const size = { width: 60, height: 30 };
const line = { isBackwards: false, isTouch: false, within, size };

const overlaps = (at: { readonly x: number; readonly y: number }, other: ReturnType<typeof box>) =>
  at.x < other.right && at.x + size.width > other.left && at.y < other.bottom && at.y + size.height > other.top;

describe("the button beside a selection", () => {
  it("stands where the person has ended, on the side that is free", () => {
    const [first, last] = [box(100, 200, 600), box(50, 240, 200)];
    const below = placeBeside({ ...line, first, last });
    expect(below).toEqual({ x: 220, y: 266 });
    expect(placeBeside({ ...line, first, last, isBackwards: true })).toEqual({ x: 70, y: 164 });
    // At an edge of what is in sight there is only one side.
    expect(placeBeside({ ...line, first: box(100, 570, 90), last: box(100, 570, 90) })?.y).toBe(534);
    expect(placeBeside({ ...line, first: box(0, 105, 9), last: box(0, 105, 9), isBackwards: true })).toEqual({
      x: 8,
      y: 131,
    });
  });

  it("leaves room for the handles of a phone, and is never above, where the phone has its own menu", () => {
    const words = box(100, 300, 90);
    for (const isBackwards of [true, false]) {
      const at = placeBeside({ ...line, first: words, last: words, isTouch: true, isBackwards });
      expect(at?.y).toBeGreaterThanOrEqual(words.bottom + 24);
    }
    // Without room below, it is at the foot of what is in sight.
    const lowest = box(100, 560, 90);
    expect(placeBeside({ ...line, first: lowest, last: lowest, isTouch: true })).toEqual({ x: 732, y: 562 });
  });

  it("covers no line of the selection while there is room, and goes with it out of sight", () => {
    const tops = Array.from({ length: 52 }, (_, index) => 90 + index * 10);
    const wrong = tops.filter((top) => {
      const [first, last] = [box(300, top, 200), box(300, top + 60, 200)];
      const at = placeBeside({ ...line, first, last });
      return (
        at !== undefined &&
        (overlaps(at, first) || overlaps(at, last) || at.y < within.top || at.y + size.height > within.bottom)
      );
    });
    expect(wrong).toEqual([]);
    expect(placeBeside({ ...line, first: box(0, 20, 9), last: box(0, 60, 9) })).toBeUndefined();
    expect(placeBeside({ ...line, first: box(0, 620, 9), last: box(0, 660, 9) })).toBeUndefined();
  });

  it("is in a corner of what is in sight when the selection fills all of that", () => {
    expect(placeBeside({ ...line, first: box(0, 0, 9), last: box(0, 900, 9) })).toEqual({ x: 732, y: 562 });
  });
});

it("knows where the texts of a row are from, the other way than it finds rows", () => {
  const turns = [
    turnOf([
      itemAt(1, { _tag: "User", text: "go" }),
      itemAt(2, {
        _tag: "Assistant",
        text: "Looking.",
        thinking: "Hm",
        toolCalls: [{ callId: CallId.make("a"), name: "bash", arguments: { command: "ls" } }],
        error: null,
      }),
      itemAt(3, { _tag: "ToolResult", callId: CallId.make("a"), name: "bash", text: "out", isError: false }),
    ]),
  ];
  expect(sourceOf(turns, "1", false)).toEqual({ place: { _tag: "Text", position: 1 } });
  expect(sourceOf(turns, "2:text", false)).toEqual({ place: { _tag: "Text", position: 2 } });
  expect(sourceOf(turns, "2:thought", false)).toEqual({ place: { _tag: "Thought", position: 2 } });
  expect(sourceOf(turns, "7:1", false)).toEqual({ place: { _tag: "Happening", position: 7, index: 1 } });
  // What it was given and what it answered are of two items.
  expect(sourceOf(turns, "a", false)).toEqual({ place: { _tag: "Call", position: 2, callId: CallId.make("a") } });
  expect(sourceOf(turns, "a", true)).toEqual({
    place: { _tag: "Call", position: 3, callId: CallId.make("a") },
    path: "/text",
  });
  // What is still being said has no place yet.
  expect(sourceOf(turns, "live:text", false)).toBeUndefined();
  expect(sourceOf(turns, "b", true)).toBeUndefined();
  const input = {
    turns,
    live: { partial: null, tools: [] },
    running: false,
    children: [],
    requests: [],
    look: USUAL_LOOK,
    expanded: new Set<string>(),
  };
  for (const id of ["1", "2:text", "2:thought", "a"]) {
    const place = sourceOf(turns, id, false)?.place;
    expect(place && anchorOf(input, place)).toBe(id);
  }
});

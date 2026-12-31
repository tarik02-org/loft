import { freeAt, roomFor } from "@loft/ui/titleBar";
import { describe, expect, it } from "vite-plus/test";

// A window of 1000 pixels. Its buttons are 140 wide at the end on Windows and Linux, and 80 at the start on a Mac.
const others = { left: 0, top: 0, right: 860, bottom: 36 };
const mac = { left: 80, top: 0, right: 1000, bottom: 36 };

describe("the room beside the buttons of a window", () => {
  it("is as wide as they lie over the row", () => {
    expect(roomFor({ left: 250, top: 0, right: 1000 }, others)).toEqual({ start: 0, end: 140 });
    expect(roomFor({ left: 48, top: 0, right: 1000 }, mac)).toEqual({ start: 32, end: 0 });
    // One that ends under the first of them.
    expect(roomFor({ left: 250, top: 0, right: 900 }, others)).toEqual({ start: 0, end: 40 });
  });

  it("is nothing for a row that is beside them, or below", () => {
    expect(roomFor({ left: 250, top: 0, right: 600 }, others)).toEqual({ start: 0, end: 0 });
    expect(roomFor({ left: 250, top: 0, right: 1000 }, mac)).toEqual({ start: 0, end: 0 });
    expect(roomFor({ left: 250, top: 500, right: 1000 }, others)).toEqual({ start: 0, end: 0 });
  });
});

describe("the first corner, with a button of our own", () => {
  // It is 40 wide and as high as a strip, and comes after the buttons of the window.
  const inBrowser = freeAt(1000, undefined, { right: 40, bottom: 37 });
  const onMac = freeAt(1000, mac, { right: 120, bottom: 37 });

  it("is kept clear by the strip that has got there, and by no other", () => {
    expect(roomFor({ left: 0, top: 0, right: 600 }, inBrowser)).toEqual({ start: 40, end: 0 });
    // Beside it, and below it.
    expect(roomFor({ left: 600, top: 0, right: 1000 }, inBrowser)).toEqual({ start: 0, end: 0 });
    expect(roomFor({ left: 0, top: 500, right: 1000 }, inBrowser)).toEqual({ start: 0, end: 0 });
  });

  it("is kept clear only as far as the sidebar has made way, so nothing jumps", () => {
    const rooms = [279, 100, 40, 25, 0].map((left) => left + roomFor({ left, top: 0, right: 1000 }, inBrowser).start);
    expect(rooms).toEqual([279, 100, 40, 40, 40]);
  });

  it("comes after the buttons of a Mac, and leaves those of others as they are", () => {
    expect(roomFor({ left: 0, top: 0, right: 1000 }, onMac)).toEqual({ start: 120, end: 0 });
    const onWindows = freeAt(1000, others, { right: 40, bottom: 37 });
    expect(roomFor({ left: 0, top: 0, right: 1000 }, onWindows)).toEqual({ start: 40, end: 140 });
  });

  it("is free without any", () => {
    expect(roomFor({ left: 0, top: 0, right: 1000 }, freeAt(1000, undefined, undefined))).toEqual({ start: 0, end: 0 });
  });
});

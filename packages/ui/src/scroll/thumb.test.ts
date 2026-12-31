import { describe, expect, it } from "vite-plus/test";

import { scrolledBy, thumbOn } from "#/scroll/thumb.ts";

const HALF = { shown: 200, whole: 400 };

describe("the thumb of a scrollbar", () => {
  it("is as long as the part in sight, and as far as one has scrolled", () => {
    expect(thumbOn(200, { ...HALF, at: 0 })).toEqual({ start: 0, length: 100 });
    expect(thumbOn(200, { ...HALF, at: 100 })).toEqual({ start: 50, length: 100 });
    expect(thumbOn(200, { ...HALF, at: 200 })).toEqual({ start: 100, length: 100 });
  });

  it("stays on its track where an iPhone draws the content further than it goes", () => {
    expect(thumbOn(200, { ...HALF, at: -40 })).toEqual({ start: 0, length: 100 });
    expect(thumbOn(200, { ...HALF, at: 260 })).toEqual({ start: 100, length: 100 });
  });

  it("can be got hold of in a very long text, and still reaches its end", () => {
    const thumb = thumbOn(200, { shown: 200, whole: 100_000, at: 99_800 });
    expect(thumb?.length).toBe(28);
    expect(thumb?.start).toBe(172);
  });

  it("is not there where nothing is out of sight, or for nothing but a rounded pixel", () => {
    expect(thumbOn(200, { shown: 200, whole: 200, at: 0 })).toBeUndefined();
    expect(thumbOn(200, { shown: 200, whole: 201, at: 0 })).toBeUndefined();
    expect(thumbOn(20, { ...HALF, at: 0 })).toBeUndefined();
  });

  it("scrolls to where it is dragged, and no further than there is", () => {
    expect(scrolledBy(50, 200, HALF)).toBe(100);
    expect(scrolledBy(-30, 200, HALF)).toBe(0);
    expect(scrolledBy(500, 200, HALF)).toBe(200);
    expect(scrolledBy(172, 200, { shown: 200, whole: 100_000 })).toBe(99_800);
  });
});

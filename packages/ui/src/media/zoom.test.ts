import { describe, expect, it } from "vite-plus/test";

import { fitting, placed, zoomed } from "./zoom.ts";

const room = { width: 1000, height: 600 };
const large = { width: 2000, height: 1000 };

describe("a picture in its room", () => {
  it("is all in sight, and never larger than it is", () => {
    expect(fitting(large, room)).toEqual({ scale: 0.5, x: 0, y: 0 });
    expect(fitting({ width: 64, height: 64 }, room).scale).toBe(1);
  });

  it("keeps what is under the pointer there as it grows", () => {
    const from = { x: 200, y: 50 };
    const view = zoomed(fitting(large, room), 2, { picture: large, room, from });
    // The same place of the picture, as it was before.
    expect([(from.x - view.x) / view.scale, (from.y - view.y) / view.scale]).toEqual([400, 100]);
  });

  it("goes along with two fingers that move", () => {
    const before = { scale: 2, x: 0, y: 0 };
    const view = zoomed(before, 2, { picture: large, room, from: { x: 0, y: 0 }, to: { x: 30, y: -20 } });
    expect(view).toEqual({ scale: 2, x: 30, y: -20 });
  });

  it("stops with its edge at that of the room, and in the middle where it has room enough", () => {
    expect(placed({ scale: 1, x: 9999, y: -9999 }, large, room)).toEqual({ scale: 1, x: 500, y: -200 });
    expect(placed({ scale: 0.5, x: 40, y: 40 }, large, room)).toEqual({ scale: 0.5, x: 0, y: 0 });
  });

  it("gets no smaller than all of it in sight, and no larger than is of use", () => {
    const from = { x: 0, y: 0 };
    expect(zoomed({ scale: 1, x: 0, y: 0 }, 0.01, { picture: large, room, from }).scale).toBe(0.5);
    expect(zoomed({ scale: 1, x: 0, y: 0 }, 99, { picture: large, room, from }).scale).toBe(8);
  });
});

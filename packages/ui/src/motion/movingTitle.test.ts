import { describe, expect, it } from "@effect/vitest";

import { drawnOn } from "#/motion/movingTitle.ts";

const way = { x: -200, y: 40, first: 40, scale: 1.5, line: 300, room: 101 };

describe("a title that goes from its page into the bar", () => {
  it("is drawn by the page while nothing is scrolled", () => {
    expect(drawnOn(way)).toMatchObject({ by: "page", below: 1 });
  });
  it("goes up as far as the page does, and gets smaller, down to the room that the bar has", () => {
    expect(drawnOn({ ...way, y: 10 })).toEqual({
      transform: "translate(-50px, 10px) scale(1.125)",
      width: 126,
      by: "way",
      below: 0,
    });
  });
  it("stays in the bar once it is there, however far the page goes", () => {
    for (const y of [0, -500]) {
      expect(drawnOn({ ...way, y })).toEqual({ transform: "none", width: undefined, by: "bar", below: 0 });
    }
  });
  it("lets the lines below the first one fade on the way", () => {
    expect(drawnOn({ ...way, y: 30 }).below).toBe(0.5);
  });
});

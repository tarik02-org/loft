import { expect, it } from "vite-plus/test";

import { placeIn, withoutPlace, withPlace } from "./placeWords.ts";

const PLACE = { side: "new", x: 120, y: 340, width: 900, height: 600 } as const;

it("says in words where in a picture a comment is, and reads that back", () => {
  const body = withPlace(PLACE, "Is this\n\na ferry?");

  expect(body).toBe("At 120, 340 of 900 × 600 px\n\nIs this\n\na ferry?");
  expect(placeIn(body)).toEqual(PLACE);
  expect(withoutPlace(body)).toBe("Is this\n\na ferry?");

  const old = { ...PLACE, side: "old" } as const;
  expect(placeIn(withPlace(old, "Gone").replaceAll("\n", "\r\n"))).toEqual(old);
});

it.each([
  "Look: At 120, 340 of 900 × 600 px\n\nIs this a ferry?",
  "At 120, 340 of 900 × 600 px or so\n\nIs this a ferry?",
  "At 1200, 340 of 900 × 600 px\n\nIs this a ferry?",
])("leaves all of a comment whose first line says no such place: %s", (body) => {
  expect(placeIn(body)).toBeUndefined();
  expect(withoutPlace(body)).toBe(body);
});

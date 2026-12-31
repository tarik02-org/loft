import { expect, it } from "vite-plus/test";

import { calledOf, metOnce, namesOf, placeOf, whoKey } from "./Who.ts";
import type { Met } from "./Who.ts";

const met = (id: string, more: Partial<Met> = {}): Met => ({
  service: "forge",
  place: "https://forge.example",
  id,
  how: "seen",
  ...more,
});

it("has each person once, however often they spoke, and knows that something was given to them", () => {
  const anna = met("7", { handle: "anna" });
  const all = [
    anna,
    met("8"),
    anna,
    met("7", { handle: "anna", how: "given" }),
    met("7", { place: "https://git.example" }),
  ];
  expect(metOnce(all)).toEqual([
    met("7", { handle: "anna", how: "given" }),
    met("8"),
    // The same number somewhere else is somebody else.
    met("7", { place: "https://git.example" }),
  ]);
});

it("keeps whom something was given to where a conversation has more people than fit", () => {
  const crowd = Array.from({ length: 500 }, (_, index) => met(`${index}`));
  const kept = metOnce([...crowd, met("last", { how: "given" })]);
  expect(kept).toHaveLength(200);
  expect(kept[0]?.id).toBe("last");
});

it("tells people apart by what stays, and calls them by the best there is", () => {
  expect(whoKey(met("7", { handle: "anna" }))).toBe(whoKey(met("7", { handle: "anna-k", name: "Anna" })));
  expect(whoKey(met("a b"))).not.toBe(whoKey(met("a", { place: "https://forge.example b" })));
  expect(calledOf(met("7"))).toBe("7");
  expect(calledOf(met("7", { handle: "anna", name: "Anna K." }))).toBe("Anna K.");
  expect(placeOf(met("7"))).toBe("forge.example");
  expect(placeOf(met("7", { place: "T0AC", placeName: "acme" }))).toBe("acme");
});

it("takes an empty name for none, and keeps of a long one what fits", () => {
  expect(namesOf({ handle: "", name: null })).toEqual({});
  expect(namesOf({ handle: "anna", name: undefined })).toEqual({ handle: "anna" });
  // It would else end with half of the last one.
  expect(namesOf({ name: "\u{1F6A2}".repeat(150) + "x" })).toEqual({ name: "\u{1F6A2}".repeat(100) });
  expect(namesOf({ name: `x${"\u{1F6A2}".repeat(150)}` }).name).toBe(`x${"\u{1F6A2}".repeat(99)}`);
});

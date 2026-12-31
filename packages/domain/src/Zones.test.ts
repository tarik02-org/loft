import { expect, it } from "vite-plus/test";

import { ZoneId } from "./Zone.ts";
import {
  ALL_ZONES,
  areBothSomewhere,
  areSame,
  eitherOf,
  isIn,
  isInNone,
  isWithin,
  lackedBy,
  NO_ZONE,
  onlyIn,
  zonesSaid,
} from "./Zones.ts";
import type { Zones } from "./Zones.ts";

const [HOME, WORK, NEW] = [ZoneId.make("home"), ZoneId.make("work"), ZoneId.make("new")];
const but = (...except: ReadonlyArray<ZoneId>): Zones => ({ _tag: "All", except });
const KINDS = [ALL_ZONES, but(WORK), but(HOME, WORK), onlyIn(HOME), onlyIn(HOME, WORK), NO_ZONE];

it.each([
  [ALL_ZONES, [true, true, true], "All zones"],
  [but(WORK), [true, false, true], "All except Work"],
  [but(HOME, WORK), [false, false, true], "All except Home, Work"],
  [onlyIn(HOME), [true, false, false], "Home"],
  [onlyIn(HOME, WORK), [true, true, false], "Home, Work"],
  [NO_ZONE, [false, false, false], "No zone"],
] as const)("is in the zones that are meant, and in a new one only as all: %j", (zones, expected, says) => {
  expect([HOME, WORK, NEW].map((id) => isIn(zones, id))).toEqual(expected);
  const known = [
    { id: HOME, name: "Home" },
    { id: WORK, name: "Work" },
  ];
  expect(zonesSaid(zones, known)).toBe(says);
});

it("needs all for all, and exceptions that are at least as wide", () => {
  expect(isWithin(ALL_ZONES, onlyIn(HOME, WORK, NEW))).toBe(false);
  expect(isWithin(but(WORK), ALL_ZONES)).toBe(true);
  expect(isWithin(but(WORK), but(WORK))).toBe(true);
  expect(isWithin(ALL_ZONES, but(WORK))).toBe(false);
  expect(isWithin(but(HOME, WORK), but(WORK))).toBe(true);
  expect(isWithin(onlyIn(HOME), but(WORK))).toBe(true);
  expect(isWithin(onlyIn(HOME, WORK), but(WORK))).toBe(false);
  expect(isWithin(NO_ZONE, NO_ZONE)).toBe(true);
  expect(lackedBy(ALL_ZONES, but(WORK))).toEqual(onlyIn(WORK));
  expect(lackedBy(but(HOME), onlyIn(WORK))).toEqual(but(HOME, WORK));
});

it("puts two together, zone by zone, whichever of them comes first", () => {
  for (const one of KINDS) {
    for (const other of KINDS) {
      const zones = [HOME, WORK, NEW];
      const isInBoth = (id: ZoneId) => isIn(one, id) && isIn(other, id);
      expect(zones.map((id) => isIn(eitherOf(one, other), id))).toEqual(
        zones.map((id) => isIn(one, id) || isIn(other, id)),
      );
      expect(zones.map((id) => isIn(lackedBy(one, other), id))).toEqual(
        zones.map((id) => isIn(one, id) && !isIn(other, id)),
      );
      // One that nobody has named stands for all that are made later.
      expect(areBothSomewhere(one, other)).toBe(zones.some(isInBoth));
      expect(areSame(one, other)).toBe(one === other);
    }
  }
  expect(isInNone(but(HOME, WORK))).toBe(false);
});

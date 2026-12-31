import type { Said, Source } from "@loft/domain/Settings";
import { expect, it } from "vite-plus/test";

import { standingIn } from "./standing.ts";

const place = (kind: Source["kind"], name: string, value: string): Said<string> => ({
  source: { kind, id: kind === "global" ? null : name, name },
  value,
});
const everywhere = place("global", "Everywhere", "Merge in acme");
const tides = place("project", "Tides", "Deploy tides");
const pier = place("project", "Pier", "Never deploy");

/** Each with whether a yes can go by it. */
const heard = (...places: ReadonlyArray<ReadonlyArray<Said<string>>>) =>
  standingIn(places).map(({ word, givesLeave }) => [word.standing, word.holds, givesLeave]);

it("has the nearest place last, and says what each holds for", () => {
  expect(heard([everywhere, tides])).toEqual([
    ["Merge in acme", "all work", true],
    ["Deploy tides", "all of this work", true],
  ]);
  expect(heard([])).toEqual([]);
});

it("gives leave only by what holds wherever the work was begun, and hears what the other places hold back", () => {
  // The agent in Pier has begun something in Tides.
  expect(heard([everywhere, tides], [everywhere, pier])).toEqual([
    ["Never deploy", "the work that this one came from", false],
    ["Merge in acme", "all work", true],
    ["Deploy tides", "all of this work", false],
  ]);
  // One inside of the other has what is said there.
  expect(heard([pier, tides], [pier])).toEqual([
    ["Never deploy", "all of this work", true],
    ["Deploy tides", "all of this work", false],
  ]);
});

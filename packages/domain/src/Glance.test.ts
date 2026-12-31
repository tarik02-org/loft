import { expect, it } from "vite-plus/test";

import { arranged, isUsual, moved, stepped, USUAL_ARRANGEMENT, withShown } from "./Glance.ts";
import type { Arrangement } from "./Glance.ts";
import { layersOf, resolve } from "./Settings.ts";

const block = (id: string, order: number) => ({ id, order });
const OWN = [block("context", 100), block("cost", 200), block("works", 300), block("lineage", 600)];
const PULLS = block("coding/pulls", 400);
const ALL = [...OWN, PULLS];

const idsOf = (blocks: typeof ALL, arrangement: Arrangement) =>
  arranged(blocks, arrangement).map(({ block: { id }, isHidden }) => (isHidden ? `(${id})` : id));

it("shows blocks by their order until somebody moves one", () => {
  expect(idsOf(ALL.toReversed(), USUAL_ARRANGEMENT)).toEqual(["context", "cost", "works", "coding/pulls", "lineage"]);
  const next = moved(ALL, USUAL_ARRANGEMENT, "lineage", { id: "context", after: false });
  expect(idsOf(ALL, next)).toEqual(["lineage", "context", "cost", "works", "coding/pulls"]);
  expect(idsOf(ALL, moved(ALL, next, "lineage", { id: "cost", after: true }))).toEqual([
    "context",
    "cost",
    "lineage",
    "works",
    "coding/pulls",
  ]);
});

it("is the usual one again once all is back in its place", () => {
  const away = moved(ALL, USUAL_ARRANGEMENT, "cost", { id: "lineage", after: true });
  expect(isUsual(away)).toBe(false);
  expect(moved(ALL, away, "cost", { id: "context", after: true })).toEqual(USUAL_ARRANGEMENT);
});

it("puts a new block beside its usual neighbor, also where others were arranged", () => {
  const mine = moved(OWN, USUAL_ARRANGEMENT, "works", { id: "context", after: false });
  expect(idsOf(OWN, mine)).toEqual(["works", "context", "cost", "lineage"]);
  expect(idsOf(ALL, mine)).toEqual(["works", "coding/pulls", "context", "cost", "lineage"]);
  expect(idsOf([...OWN, block("first/one", 1)], mine)[0]).toBe("first/one");
});

it("remembers where the block of a plugin was, and that it was hidden, while the plugin is off", () => {
  const mine = withShown(
    moved(ALL, USUAL_ARRANGEMENT, "coding/pulls", { id: "context", after: false }),
    "coding/pulls",
    false,
  );
  expect(idsOf(OWN, mine)).toEqual(["context", "cost", "works", "lineage"]);
  // Something else is arranged meanwhile.
  const later = withShown(moved(OWN, mine, "lineage", { id: "cost", after: false }), "cost", false);
  expect(idsOf(ALL, later)).toEqual(["(coding/pulls)", "context", "lineage", "(cost)", "works"]);
  expect(idsOf(ALL, withShown(later, "coding/pulls", true))[0]).toBe("coding/pulls");
});

it("steps past what somebody sees, and not past what is hidden or has nothing to say", () => {
  const seen = ["context", "works", "lineage"];
  const next = stepped(ALL, USUAL_ARRANGEMENT, "works", { by: -1, among: seen });
  expect(idsOf(ALL, next).filter((id) => seen.includes(id))).toEqual(["works", "context", "lineage"]);
  expect(stepped(ALL, next, "works", { by: -1, among: ["works", "context", "lineage"] })).toEqual(next);
});

const project = (id: string, settings: object) => ({ id, name: id, settings });

it("takes the arrangement of the narrowest place that has one, as a whole", () => {
  const everywhere = { order: [], hidden: ["cost"] };
  const own = { order: ["works", "context"], hidden: [] };
  const all = { glance: everywhere };
  expect(resolve(layersOf(all, undefined, [project("a", {})])).glance).toEqual({
    source: { kind: "global", id: null, name: "Everywhere" },
    value: everywhere,
  });
  expect(resolve(layersOf(all, undefined, [project("a", { glance: own }), project("b", {})])).glance).toEqual({
    source: { kind: "project", id: "a", name: "a" },
    value: own,
  });
});

import type { Grant, Limits, Reach } from "@loft/domain/Auth";
import { ProjectId } from "@loft/domain/Project";
import { ZoneId } from "@loft/domain/Zone";
import { expect, it } from "vite-plus/test";

import { draftOf, limitsOf, limitsText, NO_LIMITS_YET, withOneMore } from "#/programs/accessLimits.ts";

const [harbour, pier] = [ProjectId.make("harbour"), ProjectId.make("pier")];
const [work, home] = [ZoneId.make("work"), ZoneId.make("home")];
const KNOWN = {
  projects: [
    { id: harbour, parentId: null, name: "Harbour" },
    { id: pier, parentId: harbour, name: "Pier" },
  ],
  zones: [
    { id: work, name: "Work" },
    { id: home, name: "Home" },
  ],
  levels: [],
};

it("says what a token may do and where, and plainly that one without limits reaches everything", () => {
  expect(limitsText(null, KNOWN)).toBe("Full access to everything");
  const said = (...limits: Limits) => limitsText(limits, KNOWN);
  expect(said({ level: "ask", reach: { _tag: "Everywhere" } })).toBe("Ask first: all projects");
  expect(said({ level: "colleague", reach: { _tag: "Projects", projectIds: [pier] } })).toMatch(
    /^Colleague: .*Harbour.*Pier$/,
  );
  expect(said({ level: "read", reach: { _tag: "Zones", zoneIds: [work] } })).toBe("Read only: Work");
  expect(
    said(
      { level: "work", reach: { _tag: "Projects", projectIds: [harbour] } },
      { level: "ask", reach: { _tag: "Zones", zoneIds: [home] } },
      { level: "read", reach: { _tag: "Everywhere" } },
    ),
  ).toBe("Standard: Harbour; Ask first: Home; Read only: all other projects");
});

it("cuts what is long, and says how much is left out", () => {
  const many = Array.from({ length: 6 }, (_, index) => ({
    id: ProjectId.make(`p${index}`),
    parentId: null,
    name: `P${index}`,
  }));
  const grants = many.map(({ id }): Grant => ({ level: "read", reach: { _tag: "Projects", projectIds: [id] } }));
  const known = { ...KNOWN, projects: many };
  expect(limitsText(grants, known)).toBe("Read only: P0; Read only: P1; Read only: P2; 3 more");
  const together: Grant = { level: "read", reach: { _tag: "Projects", projectIds: many.map(({ id }) => id) } };
  expect(limitsText([together], known)).toBe("Read only: P0, P1, P2, 3 more");
});

const readsIn = (reach: Reach) => limitsText([{ level: "read", reach }], KNOWN);

it("does not say that a token reaches all, once all that it reached is gone", () => {
  expect(readsIn({ _tag: "Projects", projectIds: [ProjectId.make("gone")] })).toBe(
    "Read only: nothing, because all of it was deleted",
  );
  expect(readsIn({ _tag: "Zones", zoneIds: [ZoneId.make("gone")] })).toBe(
    "Read only: nothing, because all of it was deleted",
  );
});

it("makes no limits of a choice that is not finished, in any place of it", () => {
  const [first] = NO_LIMITS_YET;
  if (first === undefined) {
    throw new Error("There is no place to begin with");
  }
  const chosen = { ...first, projectIds: [harbour], zoneIds: [home] };
  const one: Limits = [{ level: "read", reach: { _tag: "Projects", projectIds: [harbour] } }];
  expect(limitsOf([chosen])).toEqual(one);
  expect(limitsOf([{ ...chosen, place: "Everywhere" }])).toEqual([{ level: "read", reach: { _tag: "Everywhere" } }]);
  expect(() => limitsOf(NO_LIMITS_YET)).toThrow("Choose a project");
  expect(() => limitsOf([{ ...first, place: "Zones" }])).toThrow("Choose a zone");
  expect(() => limitsOf(withOneMore([chosen]))).toThrow("Choose a project");
});

it("begins a change with what there is, and tells its places apart", () => {
  const limits: Limits = [
    { level: "work", reach: { _tag: "Projects", projectIds: [harbour, pier] } },
    { level: "ask", reach: { _tag: "Zones", zoneIds: [home] } },
    { level: "read", reach: { _tag: "Everywhere" } },
  ];
  expect(limitsOf(draftOf(limits))).toEqual(limits);
  const keys = withOneMore(draftOf(limits).toSpliced(0, 1)).map(({ key }) => key);
  expect(new Set(keys).size).toBe(keys.length);
});

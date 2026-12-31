import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import { ZoneId } from "@loft/domain/Zone";
import { NO_ZONE, onlyIn } from "@loft/domain/Zones";
import { expect, it } from "vite-plus/test";

import { isShownIn, leadsTo, zoneForNew } from "#/projects/zoneOfPlace.ts";

const [WORK, HOME] = [ZoneId.make("work"), ZoneId.make("home")];
const known = {
  projects: [
    { id: ProjectId.make("billing"), zoneId: WORK },
    { id: ProjectId.make("notes"), zoneId: HOME },
  ],
  threads: [
    { id: ThreadId.make("invoices"), projectId: ProjectId.make("billing") },
    { id: ThreadId.make("ideas"), projectId: ProjectId.make("notes") },
  ],
};

it("shows what is of the zone and things in none, and without a zone all", () => {
  expect(isShownIn({ id: WORK }, onlyIn(WORK))).toBe(true);
  expect(isShownIn({ id: WORK }, onlyIn(HOME, WORK))).toBe(true);
  expect(isShownIn({ id: WORK }, NO_ZONE)).toBe(true);
  expect(isShownIn({ id: WORK }, onlyIn(HOME))).toBe(false);
  expect(isShownIn(undefined, onlyIn(HOME))).toBe(true);
});

const to = (pathname: string, project?: string) => leadsTo({ pathname, project }, known);
it("tells of which zone it is what an address leads to", () => {
  expect(to("/threads/invoices")).toEqual({ _tag: "Project", zoneId: WORK });
  expect(to("/threads/ideas")).toEqual({ _tag: "Project", zoneId: HOME });
  expect(to("/projects/billing/about")).toEqual({ _tag: "Project", zoneId: WORK });
  expect(to("/", "billing")).toEqual({ _tag: "Project", zoneId: WORK });
  expect(to("/threads/removed")).toEqual({ _tag: "Gone" });
  for (const page of ["/", "/projects", "/environments", "/threads"]) {
    expect(to(page)).toEqual({ _tag: "Page" });
  }
});

it("begins something new in the zone that is shown, or else in the usual one", () => {
  const zones = [
    { id: WORK, isUsual: false },
    { id: HOME, isUsual: true },
  ];
  expect(zoneForNew(zones, { id: WORK })).toBe(WORK);
  expect(zoneForNew(zones, undefined)).toBe(HOME);
});

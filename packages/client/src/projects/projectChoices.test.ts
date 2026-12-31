import { ProjectId } from "@loft/domain/Project";
import { expect, it } from "vite-plus/test";

import { newChoiceOf, projectsFound } from "#/projects/projectChoices.ts";

const project = (id: string, name: string, parentId: string | null, touchedAt: number) => ({
  id: ProjectId.make(id),
  name,
  parentId: parentId === null ? null : ProjectId.make(parentId),
  touchedAt,
});
const all = [
  project("api", "Meridian API", null, 1),
  project("billing", "Billing", "api", 2),
  project("tides", "Tidewatch", null, 3),
];
const api = ProjectId.make("api");

it("finds by the name and by what it is inside of, the last one used first", () => {
  expect(projectsFound(all, all, "").map(({ id }) => id)).toEqual(["tides", "billing", "api"]);
  expect(projectsFound(all, all, "meridian")).toMatchObject([
    { name: "Billing", within: "Meridian API" },
    { name: "Meridian API", within: "" },
  ]);
  // One that cannot be chosen is not found, but still said of what is in it.
  expect(projectsFound(all, all.slice(1), "api")).toMatchObject([{ name: "Billing", within: "Meridian API" }]);
});

it("offers a new one by what is typed, also while others are found", () => {
  expect(newChoiceOf(all, "  ", null)).toBeUndefined();
  expect(newChoiceOf(all, " Tide ", null)).toEqual({ name: "Tide", inside: undefined, isTaken: false });
});

it("offers it inside of what is chosen", () => {
  expect(newChoiceOf(all, "Refunds", api)).toEqual({ name: "Refunds", inside: "Meridian API", isTaken: false });
});

it("says when another one is called so, wherever that is, and offers it all the same", () => {
  expect(newChoiceOf(all, "billing", null)).toEqual({ name: "billing", inside: undefined, isTaken: true });
});

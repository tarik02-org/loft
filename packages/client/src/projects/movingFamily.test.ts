import { ProjectId } from "@loft/domain/Project";
import { expect, it } from "vite-plus/test";

import { movingFamily } from "./movingFamily.ts";

const row = (name: string, parent?: string) => ({
  name,
  id: ProjectId.make(name),
  parentId: parent === undefined ? null : ProjectId.make(parent),
});

const a = row("a");
const b = row("b", "a");
const c = row("c", "a");
const d = row("d");
const projects = [a, b, c, d, row("e", "b"), row("f", "d"), row("g", "f")];

it("keeps siblings moved together and the projects inside, without gaining grandchildren", () => {
  expect(movingFamily(projects, [b, c], { parentId: d.id }).get(b.id)).toEqual({ gain: ["d", "f"], lose: ["a"] });
});

it("gains the new project and the other row, not the project above them", () => {
  expect(movingFamily(projects, [b, d], { parentId: a.id, name: "New" }).get(b.id)).toEqual({
    gain: ["New", "d"],
    lose: ["a", "c"],
  });
});

it("no longer counts rows moved to the top together as siblings", () => {
  expect(movingFamily(projects, [b, c], { parentId: null }).get(b.id)).toEqual({ gain: [], lose: ["a", "c"] });
});

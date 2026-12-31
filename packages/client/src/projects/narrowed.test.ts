import { EnvironmentId } from "@loft/domain/Environment";
import { ProjectId } from "@loft/domain/Project";
import { byId } from "@loft/domain/projectTree";
import { expect, it } from "vite-plus/test";

import { meantBy, narrowed, NOT_NARROWED } from "#/projects/narrowed.ts";
import type { Narrowed } from "#/projects/narrowed.ts";
import { treesOf } from "#/projects/threadList.ts";
import type { Branch } from "#/projects/threadList.ts";
import { projectOf, threadOf } from "@loft/domain/testing/threads";

const [server, laptop] = [EnvironmentId.make("server"), EnvironmentId.make("laptop")];
const shop = ProjectId.make("shop");
const projects = [
  projectOf("shop"),
  projectOf("cart", { parentId: shop, environmentIds: [server] }),
  projectOf("prices", { parentId: shop, environmentIds: [laptop] }),
  projectOf("boats", { environmentIds: [server, laptop] }),
];
const { open } = treesOf(
  {
    projects,
    threads: projects.map(({ id }) => threadOf(id)),
    older: [],
    requests: [],
    subscriptions: [],
    waits: [],
    outcomes: [],
    zones: [],
    settings: {},
  },
  0,
);
/** Each with what is inside of it. */
const names = (branches: ReadonlyArray<Branch>): ReadonlyArray<string> =>
  branches.flatMap(({ project, children }) => [project.id, ...names(children).map((name) => `${project.id}/${name}`)]);
const shown = (wanted: Partial<Narrowed>) =>
  names(
    narrowed(
      open,
      meantBy({ ...NOT_NARROWED, ...wanted }, byId(projects), ({ environmentIds }) => environmentIds),
    ),
  ).toSorted();

it("has all while nothing is chosen", () => {
  expect(shown({})).toEqual(["boats", "shop", "shop/cart", "shop/prices"]);
});

it("has all that is inside of a chosen project, and what a chosen one is inside of", () => {
  expect(shown({ projects: new Set([shop]) })).toEqual(["shop", "shop/cart", "shop/prices"]);
  expect(shown({ projects: new Set([ProjectId.make("cart")]) })).toEqual(["shop", "shop/cart"]);
});

it("has those that work with a chosen environment, of the chosen projects alone", () => {
  expect(shown({ environments: new Set([server]) })).toEqual(["boats", "shop", "shop/cart"]);
  expect(shown({ environments: new Set([laptop]), projects: new Set([shop]) })).toEqual(["shop", "shop/prices"]);
});

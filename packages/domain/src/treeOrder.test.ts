import { expect, it } from "vite-plus/test";

import { inTreeOrder } from "./treeOrder.ts";

const inOrder = (...paths: ReadonlyArray<string>) =>
  inTreeOrder(paths.map((path) => ({ path }))).map(({ path }) => path);

it("has folders before the files beside them, at the top as within each folder", () => {
  expect(inOrder("Cargo.lock", "README.md", "src/main.rs", "src/boats/ferry.rs", "docs/tides.md")).toEqual([
    "docs/tides.md",
    "src/boats/ferry.rs",
    "src/main.rs",
    "Cargo.lock",
    "README.md",
  ]);
});

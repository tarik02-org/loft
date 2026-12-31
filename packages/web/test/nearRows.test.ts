import { expect, it, vi } from "vite-plus/test";

import { makeNearRows } from "../src/components/timeline/nearRows.ts";

it("has the rows that are near filled, and tells only of those that come", () => {
  const { add, store } = makeNearRows();
  const heard = vi.fn<() => void>();
  store.subscribe(heard);
  expect(add(["a", "b"])).toBe(true);
  expect(add(["b"])).toBe(false);
  expect(add([])).toBe(false);
  expect(add(["b", "c"])).toBe(true);
  expect([...store.getState().keys()]).toEqual(["a", "b", "c"]);
  expect(heard).toHaveBeenCalledTimes(2);
});

it("knows how high a row was that it let go, and fills it again", () => {
  const { add, letGo, store } = makeNearRows();
  add(["a", "b"]);
  letGo(new Map([["a", 340]]));
  expect(store.getState().get("a")).toBe(340);
  expect(store.getState().get("b")).toBe("filled");
  expect(add(["a"])).toBe(true);
  expect(store.getState().get("a")).toBe("filled");
});

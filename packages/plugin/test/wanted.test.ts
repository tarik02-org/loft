import { expect, it, vi } from "vite-plus/test";

import { makeWanted } from "../src/client/wanted.ts";

it("keeps what is wanted until it is shown, for each by its name", () => {
  const wanted = makeWanted<string, { readonly line: number }>();
  wanted.want("a", { line: 1 });
  wanted.want("b", { line: 2 });
  wanted.done("a");
  expect([wanted.get("a"), wanted.get("b")]).toEqual([undefined, { line: 2 }]);
});

it("leaves a newer one, also if that is the same place again", () => {
  const wanted = makeWanted<string, { readonly line: number }>();
  const place = { line: 1 };
  wanted.want("a", place);
  const first = wanted.get("a");
  wanted.want("a", place);
  const second = wanted.get("a");
  expect(second).not.toBe(first);
  wanted.done("a", first);
  expect(wanted.get("a")).toBe(second);
  wanted.done("a", second);
  expect(wanted.get("a")).toBeUndefined();
});

it("tells of what comes and goes, and of nothing else", () => {
  const wanted = makeWanted<string, { readonly line: number }>();
  const heard = vi.fn<() => void>();
  wanted.store.subscribe(heard);
  wanted.done("a");
  expect(heard).not.toHaveBeenCalled();
  wanted.want("a", { line: 1 });
  wanted.done("a");
  expect(heard).toHaveBeenCalledTimes(2);
});

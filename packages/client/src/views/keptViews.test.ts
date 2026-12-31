import { ProjectId } from "@loft/domain/Project";
import { expect, it } from "vite-plus/test";

import { makeDevice } from "#/testing/place.ts";
import { keptViews } from "#/views/keptViews.ts";

const value = (key: string, json: string) => ({ tab: "", key, value: json });
const PROJECT = ProjectId.make("00000000-0000-4000-8000-000000000001");

it("keeps what each page could not save, and gives it out once", () => {
  const device = makeDevice();
  const [one, other] = [
    keptViews(
      "unsaved",
      () => device,
      () => "one",
    ),
    keptViews(
      "unsaved",
      () => device,
      () => "other",
    ),
  ];
  one.keep(PROJECT, [value("draft", '"Hello"')]);
  other.keep(PROJECT, [value("scroll", "1")]);
  other.keep(null, [value("open", "true")]);
  const later = keptViews(
    "unsaved",
    () => device,
    () => "later",
  );
  expect(later.take(PROJECT)).toEqual([value("draft", '"Hello"'), value("scroll", "1")]);
  expect(later.take(PROJECT)).toEqual([]);
  expect(later.take(null)).toEqual([value("open", "true")]);
});

it("keeps each kind of thing by itself", () => {
  const device = makeDevice();
  const [unsaved, left] = ["unsaved", "left"].map((name) =>
    keptViews(
      name,
      () => device,
      () => "one",
    ),
  );
  unsaved?.keep(PROJECT, [value("draft", "1")]);
  left?.keep(PROJECT, [value("open", "true")]);
  expect(left?.take(PROJECT)).toEqual([value("open", "true")]);
  expect(unsaved?.take(PROJECT)).toEqual([value("draft", "1")]);
});

it("forgets what was saved after all, and everything when somebody signs out", () => {
  const device = makeDevice();
  const views = keptViews(
    "unsaved",
    () => device,
    () => "one",
  );
  views.keep(null, [value("draft", "1")]);
  views.keep(null, []);
  expect(views.take(null)).toEqual([]);
  views.keep(PROJECT, [value("draft", "1")]);
  views.clear();
  expect(views.take(PROJECT)).toEqual([]);
});

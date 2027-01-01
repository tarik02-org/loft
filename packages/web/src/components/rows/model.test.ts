import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import { StoredLayout, normalize, addSpacer, changeForm, move, removeSpacer, PRESETS } from "./model.ts";

const valid = Schema.is(StoredLayout);

it("accepts a missing keep flag but rejects a form on the wrong item", () => {
  const lanes = { top: ["title:wrap"], middle: [], bottom: [], hidden: [] };

  expect(valid(lanes)).toBe(true);
  expect(valid({ ...lanes, bottom: ["environment:wrap"] })).toBe(false);
});

it("keeps the first form, restores missing items to Hidden and limits spacers across lines", () => {
  const layout = normalize({
    top: ["title:wrap", "spacer"],
    middle: ["title:truncate", "spacer", "spacer", "spacer"],
    bottom: ["spacer", "spacer", "spacer"],
    hidden: [],
  });

  expect(layout.middle).toEqual(["spacer", "spacer", "spacer"]);
  expect(layout.bottom).toEqual(["spacer", "spacer"]);
  expect(layout.hidden).toHaveLength(9);
  expect(layout.hidden).not.toContain("title:truncate");
  expect(layout.keep).toBe(false);

  expect(addSpacer(layout, "hidden")).toEqual(layout);
  expect(removeSpacer(layout, "middle", 2).middle).toHaveLength(2);
});

it("moves a title within and across lines without losing its form or changing the preset", () => {
  const wrapped = changeForm(PRESETS.compact, "title:wrap");
  const last = move(wrapped, "top", 1, "top", 4);
  expect(last.top).toEqual(["status", "spacer", "outcome", "time", "title:wrap"]);

  const first = move(last, "top", 4, "bottom", 0);
  expect(first.bottom).toEqual(["title:wrap"]);
  expect(first.top).toEqual(["status", "spacer", "outcome", "time"]);

  expect(PRESETS.compact.top[1]).toBe("title:truncate");
});

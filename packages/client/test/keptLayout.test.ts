import { expect, it } from "vite-plus/test";

import { layoutOf, NOTHING_KEPT, partsOf } from "#/tabs/keptLayout.ts";

const DRAWN = { grid: { width: 1250, height: 900 }, panels: { files: { id: "files" } }, activeGroup: "1" };

it("reads an arrangement that was kept before there was a rule", () => {
  expect(partsOf(DRAWN)).toEqual({ drawn: DRAWN, kept: NOTHING_KEPT });
  expect(partsOf(null)).toEqual({ drawn: null, kept: NOTHING_KEPT });
});

it("gives back what was kept, and leaves the library its own", () => {
  const kept = {
    ...NOTHING_KEPT,
    homes: { files: "2" },
    areas: { "2": "main" as const },
    previews: ["context"],
    sizes: { width: 1250, height: 900, groups: { "2": { width: 500, height: 900 } } },
  };
  expect(partsOf(layoutOf(DRAWN, kept))).toEqual({ drawn: DRAWN, kept });
});

it("keeps the tabs of an arrangement whose other part cannot be read", () => {
  expect(partsOf({ ...DRAWN, loft: { homes: "none" } })).toEqual({ drawn: DRAWN, kept: NOTHING_KEPT });
});

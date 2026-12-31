import { expect, it } from "vite-plus/test";

import * as Iso from "./Iso.ts";

it("writes a time", () => {
  const at = Date.UTC(2026, 0, 31, 18, 5, 9);
  expect([Iso.of(at), Iso.minute(at)]).toEqual(["2026-01-31T18:05:09.000Z", "2026-01-31T18:05"]);
});

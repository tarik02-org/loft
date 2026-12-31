import { CallId } from "@loft/domain/CallId";
import type * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import { CALLS } from "./calls.ts";

const row = (name: string, given: Schema.JsonObject) =>
  CALLS.labels[`aperture__${name}`]?.({
    call: { callId: CallId.make("1"), name: `aperture__${name}`, arguments: given },
    status: "done",
  });

it("says what was done in browsers, and what a script was for if it says so", () => {
  expect(row("open_browser", { url: "https://example.com/plans" })).toBe("Opened https://example.com/plans");
  expect(row("open_browser", {})).toBe("Opened a browser");
  expect(row("execute", { code: "// Fill in the form\nawait page.click('b')" })).toBe(
    "Worked in a browser: Fill in the form",
  );
  expect(row("execute", { code: "await page.click('b')" })).toBe("Worked in a browser");
  expect(row("use_address", { address: "app.test", port: 3000 })).toBe("Led app.test to port 3000");
  expect(row("use_address", { address: "app.test", ends: true })).toBe("Gave up app.test");
});

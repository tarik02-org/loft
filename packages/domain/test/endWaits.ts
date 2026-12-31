import { afterEach } from "vite-plus/test";

import { endWaits, openWaits } from "../src/testing/openWaits.ts";

// A test that fails otherwise may leave some open too, which then says how far it came.
afterEach(({ task }) => {
  const never = task.result?.state === "fail" ? endWaits() : undefined;
  // Those that a test interrupted itself are of no interest to the next.
  openWaits.clear();
  if (never !== undefined) {
    throw never;
  }
});

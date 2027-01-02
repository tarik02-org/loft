import { expect, it } from "@effect/vitest";

import { afterFailure, MOST_WAITS } from "./afterFailure.ts";

const MINUTE = 60_000;
const limited = {
  reason: "rate_limit",
  left: 8 * MINUTE,
  waits: 0,
  hasBackup: true,
  settings: { waitMinutes: 10, switchAfterWait: true },
} as const;

it("waits for a limit that lifts soon, and switches for a longer one", () => {
  expect(afterFailure(limited)).toBe("wait");
  expect(afterFailure({ ...limited, left: 10 * MINUTE })).toBe("wait");
  expect(afterFailure({ ...limited, left: 10 * MINUTE + 1 })).toBe("switch");
  expect(afterFailure({ ...limited, settings: { ...limited.settings, waitMinutes: 0 } })).toBe("switch");
});

it("waits however long it takes if there is no backup", () => {
  const days = { ...limited, left: 60 * 60 * MINUTE, hasBackup: false };
  expect(afterFailure(days)).toBe("wait");
  expect(afterFailure({ ...days, settings: { waitMinutes: 0, switchAfterWait: false } })).toBe("wait");
});

it("switches after a wait in vain, unless that is turned off", () => {
  const again = { ...limited, waits: 1 };
  expect(afterFailure(again)).toBe("switch");
  expect(afterFailure({ ...again, settings: { waitMinutes: 10, switchAfterWait: false } })).toBe("wait");
  // Another thread is trying the model, and nobody knows yet that it was in vain.
  expect(afterFailure({ ...again, left: 0 })).toBe("wait");
});

it("never waits for what a pause does not mend, and not for ever", () => {
  for (const reason of ["auth", "transient", "prompt", "context_length"] as const) {
    expect(afterFailure({ ...limited, reason })).toBe("switch");
    expect(afterFailure({ ...limited, reason, hasBackup: false })).toBe("end");
  }
  expect(afterFailure({ ...limited, waits: MOST_WAITS, hasBackup: false })).toBe("end");
});

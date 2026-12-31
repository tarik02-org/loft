import { expect, it } from "vite-plus/test";

import { whileAtWork } from "./whenRead.ts";
import type { CallInTheWay } from "./whenRead.ts";

const now = 3_600_000;
const minutesAgo = (minutes: number) => now - minutes * 60_000;
const command: CallInTheWay = { name: "bash", since: minutesAgo(8), goesOnWithout: true };
const heard = (calls: ReadonlyArray<CallInTheWay>, isHeardAtOnce = false) => whileAtWork(calls, { isHeardAtOnce, now });

it("says that a message is read before the next step, and how soon where the agent goes on without its calls", () => {
  expect(heard([])).toBe("It is at work, and reads this before its next step.");
  expect(heard([command])).toBe(
    "It is at work, and reads this before its next step, within 2 minutes. It has been in `bash` for 8m.",
  );
  expect(heard([{ ...command, since: now }])).toBe(
    "It is at work, and reads this before its next step, within 2 minutes. It is in `bash`.",
  );
});

it("promises no time for what another server runs", () => {
  expect(heard([command, { ...command, goesOnWithout: "unknown" }])).toBe(
    "It is at work, and reads this before its next step. It has been in `bash` for 8m.",
  );
});

it("names the call that has to end first", () => {
  expect(heard([command, { name: "sync", since: minutesAgo(3), goesOnWithout: false }])).toBe(
    "It is at work, and reads this once its `sync` is done, which has run for 3m.",
  );
});

it("says that the person has to answer first, and what, where that is told", () => {
  const asking = { name: "ask_person", since: minutesAgo(5), goesOnWithout: false } as const;
  expect(heard([{ ...asking, asks: "Which\nport?" }])).toBe(
    'It waits for the person to answer "Which port?", and reads this after that.',
  );
  expect(heard([{ ...asking, name: "bash", asks: true }])).toBe(
    "It waits for what the person says to its `bash`, and reads this after that.",
  );
});

it("says that an agent hears at once whom it works for", () => {
  expect(heard([command], true)).toBe("It is at work, and reads this now.");
  expect(heard([{ ...command, goesOnWithout: false }], true)).toContain("once its `bash` is done");
});

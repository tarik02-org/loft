import * as Equal from "effect/Equal";
import * as Redacted from "effect/Redacted";
import { expect } from "vite-plus/test";

const areTold = () => {
  try {
    expect(Redacted.make("one")).not.toEqual(Redacted.make("other"));
    return true;
  } catch {
    return false;
  }
};

// What is `Redacted` keeps its value elsewhere, so expectations would take any two of them for the same. Several files
// of tests have one process, and what is added here stays in it.
if (!areTold()) {
  expect.addEqualityTesters([
    (one, other) => (Redacted.isRedacted(one) && Redacted.isRedacted(other) ? Equal.equals(one, other) : undefined),
  ]);
}

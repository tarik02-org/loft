import { expect, it } from "vite-plus/test";

import { AccountId } from "../contract/Forge.ts";
import type { MyPull } from "../contract/Forge.ts";
import { standingOf } from "./pullStanding.ts";

const says = (more: Partial<MyPull>) =>
  standingOf({
    ref: { accountId: AccountId.make("ann"), repository: "acme/app", kind: "pull", number: 1 },
    url: "",
    title: "",
    author: null,
    updatedAt: 0,
    state: "open",
    labels: [],
    head: null,
    checked: "passing",
    merging: "possible",
    why: "own",
    ...more,
  })?.says;

it("says first what somebody has to act on", () => {
  expect(says({})).toBe("Ready to merge");
  expect(says({ checked: "failing" })).toBe("Checks failed");
  expect(says({ checked: "failing", merging: "conflicts" })).toBe("Conflicts");
  expect(says({ why: "asked" })).toBe("Review requested");
  expect(says({ why: "asked", checked: "failing", merging: "conflicts" })).toBe("Review requested");
  expect(says({ state: "draft" })).toBe("Draft");
  expect(says({ state: "draft", checked: "failing" })).toBe("Checks failed");
  expect(says({ checked: "pending" })).toBe("Checks running");
});

it("says nothing of what is not known, or is held up by a rule", () => {
  expect(says({ checked: null })).toBeUndefined();
  expect(says({ checked: null, merging: "unknown", why: "other" })).toBeUndefined();
  expect(says({ merging: "blocked" })).toBeUndefined();
});

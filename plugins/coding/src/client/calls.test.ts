import { CallId } from "@loft/domain/CallId";
import type { CallStatus } from "@loft/plugin/client/Calls";
import { expect, it } from "vite-plus/test";

import { ISSUES, PULLS, REPOS } from "./calls.ts";

const labels = { ...PULLS.labels, ...ISSUES.labels, ...REPOS.labels };
const row = (name: string, given: Record<string, string | boolean>, status: CallStatus = "done") =>
  labels[name]?.({ call: { callId: CallId.make("1"), name, arguments: given }, status });

it("says which repository or branch it was, as far as the call does", () => {
  expect(row("repos__clone", { repository: "acme/app", path: "~/app" })).toBe("Cloned acme/app");
  expect(row("repos__pull", {})).toBe("Pulled the branch");
  expect(row("repos__push", { branch: "fix", repository: "acme/app" })).toBe("Pushed fix of acme/app");
  expect(row("repos__push", { branch: "fix", to: "later" }, "failed")).toBe("Didn't push later");
  expect(row("repos__push", { branch: "old", delete: true })).toBe("Deleted old on its host");
  expect(row("repos__read_release", { repository: "acme/app", tag: "v2" })).toBe("Read the release v2 of acme/app");
});

it("calls a pull request and an issue by its number, whichever way the agent named it", () => {
  const address = "https://github.com/acme/app/pull/12";
  expect(row("pulls__read", { pull: address })).toBe("Read acme/app#12");
  expect(row("pulls__read", { pull: "https://git.example.com/a/b/c/-/merge_requests/3" })).toBe("Read a/b/c#3");
  expect(row("pulls__merge", { pull: "acme/app#12" }, "running")).toBe("Merging acme/app#12");
  expect(row("pulls__merge", {}, "failed")).toBe("Didn't merge the pull request");
  expect(row("issues__move", { issue: "ABC-1", to: "Done" })).toBe("Moved ABC-1 to Done");
  expect(row("issues__search", { text: "slow  list" })).toBe("Looked for issues: slow list");
});

it("tells a comment from a discussion that it only settles", () => {
  expect(row("pulls__comment", { pull: "acme/app#12", text: "Done.", isResolved: true })).toBe(
    "Commented on acme/app#12",
  );
  expect(row("pulls__comment", { pull: "acme/app#12", isResolved: true })).toBe("Settled a discussion of acme/app#12");
});

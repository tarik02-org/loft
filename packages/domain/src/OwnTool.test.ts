import { expect, it } from "vite-plus/test";

import { isOwnTool, ownCall } from "./OwnTool.ts";

it("reads what a call says of itself, however the rest of it is written", () => {
  expect(ownCall("bash", { command: "ls", cwd: "~/loft", timeout: "ten" })).toEqual({
    tool: "bash",
    given: { command: "ls", cwd: "~/loft" },
  });
  // Models write what to change in several ways, and the tool makes sense of them.
  expect(ownCall("edit", { at: "mac", path: "/a.ts", oldText: "a", newText: "b" })).toEqual({
    tool: "edit",
    given: { at: "mac", path: "/a.ts" },
  });
  const to = { at: "workspace", path: "/b" };
  expect(ownCall("copy", { from: { at: "mac", path: "/a" }, to })).toMatchObject({ tool: "copy", given: { to } });
});

it("reads nothing in a call of another tool, or in one without what it needs", () => {
  expect(ownCall("tracker__read", { path: "/a" })).toBeUndefined();
  expect(ownCall("toString", {})).toBeUndefined();
  expect(ownCall("bash", { cmd: "ls" })).toBeUndefined();
  expect(ownCall("read", undefined)).toBeUndefined();
  expect([isOwnTool("bash"), isOwnTool("tracker__read")]).toEqual([true, false]);
});

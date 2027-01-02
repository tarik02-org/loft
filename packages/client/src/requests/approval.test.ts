import { PluginActionKind } from "@loft/domain/Access";
import { expect, it } from "vite-plus/test";

import { detailOf } from "./approval.ts";

const action = {
  kind: PluginActionKind.make("kubernetes.apply"),
  target: "home/shop/ConfigMap/web",
  detail: "--- a\n+++ b",
};

it("says what the detail of a plugin's action is, and takes it for the agent's words where nobody knows", () => {
  const known = (detailAs?: "command" | "diff") => [
    { kind: action.kind, does: "change *", ...(detailAs === undefined ? {} : { detailAs }) },
  ];
  expect(detailOf({ action }, known("diff"))).toEqual({ title: "What changes", isCode: true, isDiff: true });
  expect(detailOf({ action }, known("command"))).toEqual({ title: "Command", isCode: true });
  expect(detailOf({ action }, known())).toEqual({ title: "In the agent's words", isCode: false });
  // The plugin is off by now, and its request still stands there.
  expect(detailOf({ action }, [])).toEqual({ title: "In the agent's words", isCode: false });
});

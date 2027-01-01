import { agent, calls, openApp, user } from "./app.ts";

import { CallId } from "@loft/domain/CallId";
import { expect, it } from "vite-plus/test";

it("opens a saved turn without a checkout and reveals a folded file from the same card", async () => {
  const app = await openApp(["tides"]);
  app.workFor("tides", {
    files: [
      {
        path: "tides.ts",
        added: 1,
        removed: 1,
        text: "diff --git a/tides.ts b/tides.ts\n--- a/tides.ts\n+++ b/tides.ts\n@@ -1 +1 @@\n-ebb\n+flow\n",
        isTooLong: false,
      },
    ],
  });
  app.say("tides", "idle", [
    user("Change the tides"),
    calls("written", "write", { path: "notes.txt", content: "View from the pier" }),
    { _tag: "ToolResult", callId: CallId.make("written"), name: "write", isError: false, text: "Done" },
    agent("All done."),
  ]);

  await app.open("tides");
  await app.sees("All done.");
  expect(app.count("2 files changed")).toBe(1);

  await app.press("Open diff");
  await app.press("Collapse all files");
  await app.button("Expand all files");

  await app.open("tides");
  app.buttonsSaying("tides.ts")[0]?.click();
  await app.button("Collapse all files");

  await app.press("Collapse all files");
  await app.button("Expand all files");

  await app.open("tides");
  app.say("tides", "idle", [
    calls("resumed", "write", { path: "later.txt", content: "An update" }),
    { _tag: "ToolResult", callId: CallId.make("resumed"), name: "write", isError: false, text: "Done" },
    agent("One more change."),
  ]);
  await app.sees("3 files changed");
  app.buttonsSaying("later.txt")[0]?.click();
  await app.button("Collapse all files");
  expect(app.tabs().filter((title) => title.includes("Turn diff"))).toHaveLength(1);
});

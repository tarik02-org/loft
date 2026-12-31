import { oneHere, openApp } from "./app.ts";
import { agent, calls, user } from "./conversations.ts";

import { CallId } from "@loft/domain/CallId";
import { ThreadId } from "@loft/domain/Thread";
import { beforeAll, expect, it } from "vite-plus/test";

// A command that waits for what a person types, such as a password, needs them as much as a question does.

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["one", "two", "three"]);
  app.say("two", "idle", [user("First."), agent("Answer.")]);
  app.say("one", "running", [user("First."), calls("typed", "bash", { command: "sudo ls", description: "Sudo" })]);
});

const runs = () => oneHere("section[aria-label='Running now']")?.textContent ?? "";

it("is counted in the title of the page", async () => {
  await app.open("two");
  await app.sees("Answer.");
  expect(document.title).toBe("Loft");
  app.know("three", { leftCalls: [{ callId: CallId.make("c"), tool: "bash", needsPerson: true }] });
  await app.until("the count in the title", () => document.title === "(1) Loft");
});

it("is first among what goes on beside a thread, and what only works is folded away", async () => {
  await app.open("one");
  for (const id of ["h1", "h2"]) {
    app.know(id, { state: "running", parent: { threadId: ThreadId.make("one"), callId: CallId.make(`call ${id}`) } });
  }
  const silence = { since: Date.now() - 60_000, isInteractive: true };
  const typed = { callId: CallId.make("typed"), name: "bash", output: "", calls: [], isLeft: true as const, silence };
  app.server.tell(
    "threads.events",
    [{ _tag: "Live", live: { partial: null, tools: [typed] } }],
    ({ threadId }) => threadId === "one",
  );
  app.leaveField();
  expect(app.key("B", { ctrlKey: true, shiftKey: true, code: "KeyB" })).toBe(true);
  await app.until("the block with three things", () => runs().includes("2 more running"));
  expect(runs()).toContain("Needs you");
});

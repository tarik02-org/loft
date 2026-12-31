import { oneHere, openApp } from "./app.ts";

import { CallId } from "@loft/domain/CallId";
import { SubscriptionId } from "@loft/domain/Subscription";
import { ThreadId } from "@loft/domain/Thread";
import type { ThreadWaits, WaitsFor } from "@loft/domain/WaitsFor";
import { expect, it } from "vite-plus/test";

import { says } from "@loft/client/testing/turns";

const waits = new Map<string, ReadonlyArray<WaitsFor>>();
const app = await openApp(["tides", "charts", "harbors", "lights"], (server) => {
  server.answer("threads.waits", () =>
    [...waits].map(([threadId, all]): ThreadWaits => ({ threadId: ThreadId.make(threadId), waits: all })),
  );
});
const nowWaits = (name: string, all: ReadonlyArray<WaitsFor>) => {
  waits.set(name, all);
  app.server.tell("changes.watch", [["waits"]]);
};

const since = Date.now() - 60_000;
const command: WaitsFor = { _tag: "Call", name: "Run the tests", since, callId: CallId.make("a"), tool: "bash" };
const helper = (name: string): WaitsFor => ({ _tag: "Subagent", name, since, threadId: ThreadId.make(name) });
const event: WaitsFor = {
  _tag: "Event",
  name: "tracker/issue.opened",
  since,
  subscriptionId: SubscriptionId.make("one"),
};
const limit: WaitsFor = { _tag: "Limit", name: "Reset of the usage limit", since, at: Date.now() + 40 * 60_000 };

const line = () => oneHere("[data-waits-line]");
const said = () => line()?.textContent;
/** What the marks in the sidebar are called. */
const marks = () => [...document.querySelectorAll("aside [role=img]")].map((mark) => mark.getAttribute("aria-label"));
const ofLimit = () => marks().filter((label) => label?.startsWith("Waiting for the reset of the usage limit"));

it("says above the message field what a thread at rest goes on after, until nothing is left", async () => {
  app.say("tides", "idle", [{ _tag: "User", text: "When is high water?" }, says("I look.")]);
  await app.open("tides");
  await app.sees("I look.");
  expect(line()).toBeNull();
  nowWaits("tides", [helper("charts"), helper("lights"), command, event]);
  await app.until("the line", () => line() !== null);
  expect(said()).toBe("Continues after:2 subagents·Run the tests·tracker/issue.opened");
  nowWaits("tides", []);
  await app.until("no line", () => line() === null);
});

it("shows several of a kind one by one, each of which leads to it", async () => {
  app.say("charts", "idle", [{ _tag: "User", text: "Draw them" }, says("Two draw.")]);
  await app.open("charts");
  nowWaits("charts", [helper("harbors"), helper("lights")]);
  await app.press("2 subagents");
  expect((await app.button("harbors")).textContent).toBe("harbors");
  await app.press("lights");
  await app.comesTo("lights");
});

it("says which sandbox a thread is to have again, and has a person end that", async () => {
  app.say("harbors", "idle", [{ _tag: "User", text: "Build it" }, says("I wait.")]);
  await app.open("harbors");
  nowWaits("harbors", [{ _tag: "Sandbox", name: "box-1f2e", since }]);
  await app.until("the line", () => line() !== null);
  expect(said()).toBe("Continues after:box-1f2e");
  await app.press("box-1f2e");
  await app.press("Stop waiting");
  await app.until("it to be asked for", () => app.server.asked("threads.stop").length > 0);
  expect(app.server.asked("threads.stop")).toMatchObject([{ threadId: "harbors" }]);
  nowWaits("harbors", []);
  await app.until("no line", () => line() === null);
});

it("says of an agent at work only what runs beside it", async () => {
  app.say("harbors", "running", [{ _tag: "User", text: "Look at them" }]);
  await app.open("harbors");
  nowWaits("harbors", [command, event, limit]);
  await app.until("the line", () => line() !== null);
  expect(said()).toBe("Meanwhile:Run the tests");
});

it("marks a thread in the list that goes on by itself, and no news in it", async () => {
  app.say("lights", "idle", [{ _tag: "User", text: "Are they on?" }, says("I wait.")]);
  await app.open("tides");
  nowWaits("lights", [limit]);
  await app.until("the mark", () => ofLimit().length > 0);
  expect(ofLimit()).toHaveLength(1);
});

it("says that what a thread waits for is paused while its project is settled, and what its agent began is not", async () => {
  app.say("tides", "idle", [{ _tag: "User", text: "When is high water?" }, says("I look.")]);
  await app.open("tides");
  nowWaits("tides", [command, event]);
  await app.until("the line", () => said() === "Continues after:Run the tests·tracker/issue.opened");
  app.settleProject("tides", true);
  await app.until("it to be paused", () => said()?.includes("Paused") === true);
  expect(said()).toBe("Continues after:Run the testsPaused while settled:tracker/issue.openedReopen");
  nowWaits("tides", [event]);
  await app.until("nothing else", () => said() === "Paused while settled:tracker/issue.openedReopen");
  await app.press("Reopen");
  await app.until("it to go on", () => said() === "Continues after:tracker/issue.opened");
  expect(app.server.asked("projects.update").at(-1)).toEqual({ projectId: "project of tides", settled: false });
  nowWaits("tides", []);
  await app.until("no line", () => line() === null);
  // An automation may rest there, which is none of its waits.
  app.settleProject("tides", true);
  await app.until("a word of it", () => said() === "SettledReopen");
});

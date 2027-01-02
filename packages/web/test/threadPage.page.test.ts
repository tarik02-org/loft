import { agent, allHere, openApp, user } from "./app.ts";

import { Rejected } from "@loft/domain/error";
import { afterEach, beforeAll, expect, it } from "vite-plus/test";

// What the page of a thread holds together: what is written, over messages that are edited, other threads and an agent
// that ends. Where somebody is in the conversation is in `threadReading.test.ts`.

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp([
    "edit-ended",
    "edited",
    "edit-left",
    "edit-refused",
    "versions-at-work",
    "forked",
    "one-draft",
    "other-draft",
    "stopped",
    "cut",
    "failed",
    "again",
    "closed",
    "summed-up",
    "summed-up-long-ago",
    "being-summed-up",
    "forgotten",
    "elsewhere",
  ]);
});
afterEach(() => {
  const { unknown } = app.server;
  if (unknown.size > 0) {
    throw new Error(`The stand-in has no answer to ${[...unknown].join(", ")}`);
  }
});
const of =
  (name: string) =>
  ({ threadId }: { readonly threadId: string }) =>
    threadId === name;

/** Opens a thread with two questions, and begins to write the second one anew. */
async function editSecond(name: string, draft: string) {
  app.say(name, "idle", [user("First."), agent("Answer to it."), user("Second."), agent("Its old answer.")]);
  await app.open(name);
  await app.sees("Its old answer.");
  if (draft !== "") {
    await app.write(draft);
  }
  await app.press("Edit from here");
  await app.sees("Editing a message");
  await app.until("the message in its field", () => app.written() === "Second.");
}

it("writes a message anew beside what was begun, which is there again once that is ended", async () => {
  await editSecond("edit-ended", "Half a thought");
  await app.press("Cancel editing");
  await app.misses("Editing a message");
  await app.until("the draft", () => app.written() === "Half a thought");
  expect(app.server.asked("threads.edit", of("edit-ended"))).toEqual([]);
  expect(app.count("Its old answer.")).toBe(1);
});

it("sends an edited message as another version, and leads back to the one before", async () => {
  await editSecond("edited", "Half a thought");
  await app.write(" But another one");
  app.send();
  await app.misses("Its old answer.");
  await app.misses("Editing a message");
  expect(app.server.asked("threads.edit", of("edited"))).toMatchObject([
    { position: 3, message: { text: "Second. But another one" } },
  ]);
  app.say("edited", "idle", [agent("Its new answer.")]);
  await app.sees("Its new answer.");
  await app.sees("2/2");
  await app.until("the draft", () => app.written() === "Half a thought");
  await app.press("Previous version");
  await app.sees("Its old answer.");
  await app.sees("1/2");
  expect(app.count("Its new answer.")).toBe(0);
  expect(app.count("Answer to it.")).toBe(1);
});

it("goes on with an edit after a visit to another thread", async () => {
  await editSecond("edit-left", "");
  await app.write(" With more");
  await app.open("elsewhere");
  expect(app.count("Editing a message")).toBe(0);
  await app.open("edit-left");
  await app.sees("Editing a message");
  await app.until("what was written", () => app.written() === "Second. With more");
});

it("leaves an edit that the server refuses in its field, and says why", async () => {
  await editSecond("edit-refused", "");
  app.server.refuse(
    "threads.edit",
    new Rejected({ reason: { _tag: "Unavailable" }, detail: "The model is gone" }),
    of("edit-refused"),
  );
  app.send();
  await app.sees("Couldn't edit the message");
  await app.sees("The model is gone");
  await app.until("the message in its field again", () => app.written() === "Second.");
  expect(app.count("Editing a message")).toBe(1);
  expect(app.count("Its old answer.")).toBe(1);
});

it("asks before it stops an agent to show another version", async () => {
  app.say("versions-at-work", "idle", [user("First."), agent("One answer.")]);
  app.edit("versions-at-work", 1, "First, but else.");
  await app.open("versions-at-work");
  await app.sees("2/2");
  await app.button("Stop");
  await app.press("Previous version");
  await app.press("Stop and switch");
  await app.sees("One answer.");
  await app.sees("1/2");
  expect(app.server.asked("threads.choose", of("versions-at-work"))).toHaveLength(1);
});

it("goes on from the whole conversation after a summary, and back to that", async () => {
  const summary = { _tag: "Compaction", summary: "It was about tides." } as const;
  app.say("summed-up", "idle", [user("First."), agent("One answer."), summary]);
  await app.open("summed-up");
  await app.press("Continue from the full thread");
  await app.misses("Context compacted");
  await app.sees("One answer.");
  await app.sees("Continues from the full thread");
  // There is nothing to choose from yet, only a way back.
  await app.misses("2/2");
  await app.press("Back to the summary");
  await app.sees("Context compacted");
  await app.misses("Continues from");
  await app.press("Continue from the full thread");
  await app.misses("Context compacted");
  // Once something was said there, it is a version as others are.
  app.say("summed-up", "idle", [user("From all of it."), agent("Another answer.")]);
  await app.sees("2/2");
  await app.misses("Back to the summary");
  await app.press("Previous version");
  await app.sees("Continues from the summary");
  await app.sees("1/2");
  // What was said since would be lost.
  app.say("summed-up-long-ago", "idle", [user("First."), agent("One answer."), summary, user("Second.")]);
  await app.open("summed-up-long-ago");
  await app.sees("Context compacted");
  expect(app.count("Continue from the full thread")).toBe(0);
});

it("has a long thread summed up before a message, unless the person keeps it whole for that one", async () => {
  app.forget("forgotten", 240_000);
  app.say("forgotten", "idle", [user("First."), agent("One answer.")]);
  await app.open("forgotten");
  await app.press("Compact 240K");
  await app.button("Keep 240K");
  await app.write("With all of it");
  app.send();
  await app.sees("With all of it");
  await app.until("the message", () => app.server.asked("threads.send", of("forgotten")).length === 1);
  app.say("forgotten", "idle", [agent("Another answer.")]);
  await app.sees("Another answer.");
  await app.button("Compact 240K");
  await app.write("In short");
  app.send();
  await app.until("the other message", () => app.server.asked("threads.send", of("forgotten")).length === 2);
  expect(app.server.asked("threads.send", of("forgotten")).map(({ message }) => message)).toEqual([
    { text: "With all of it", attachmentIds: [] },
    { text: "In short", attachmentIds: [], sumUpFirst: true },
  ]);
});

it("says that a thread at rest is summed up, and for how long, and stops that", async () => {
  app.say("being-summed-up", "idle", [user("First."), agent("What is said in this thread alone.")]);
  await app.open("being-summed-up");
  await app.sees("What is said in this thread alone.");
  const live = { partial: null, tools: [], summingUpSince: Date.now() - 65_000 };
  app.server.tell("threads.events", [{ _tag: "Live", live }], of("being-summed-up"));
  await app.until("its row", () => document.querySelector("[data-anchor=summing-up]") !== null);
  // Without a layout nothing tells the page that it is higher now, and it draws what is in sight once it is looked at.
  app.scrollTo(1);
  await app.sees("Compacting the thread");
  await app.sees("1m");
  await app.press("Stop compacting");
  expect(app.server.asked("threads.stop", of("being-summed-up"))).toHaveLength(1);
});

it("forks from an answer into a thread beside it", async () => {
  app.say("forked", "idle", [user("First."), agent("Answer to it.")]);
  await app.open("forked");
  await app.button("Fork from this answer");
  app.say("forked", "running", [user("Second.")]);
  await app.sees("Second.");
  await app.press("Fork from this answer");
  await app.comesTo("Fork of forked");
  await app.sees("Answer to it.");
  await app.misses("Second.");
  expect(app.tabs()).toEqual(["forked", "Fork of forked"]);
});

it("has the draft of each thread, whichever is shown", async () => {
  await app.open("one-draft");
  await app.write("For the one");
  await app.open("other-draft");
  expect(app.written()).toBe("");
  await app.write("For the other");
  await app.open("one-draft");
  await app.until("the first draft", () => app.written() === "For the one");
  await app.open("other-draft");
  await app.until("the second draft", () => app.written() === "For the other");
});

it("stops the agent with the button and not with Escape, and has it continue", async () => {
  app.say("stopped", "running", [user("Work."), agent("So far.")]);
  await app.open("stopped");
  await app.button("Stop");
  app.key("Escape");
  app.leaveField();
  app.key("Escape");
  await app.press("Stop");
  await app.press("Continue");
  await app.button("Stop");
  expect(app.server.asked("threads.stop", of("stopped"))).toHaveLength(1);
  expect(app.server.asked("threads.goOn", of("stopped"))).toHaveLength(1);
});

it("closes the bold words in which an agent was stopped", async () => {
  app.say("cut", "stopped", [
    user("Work."),
    { _tag: "Assistant", text: "So far **very we", thinking: "", toolCalls: [], error: null, stopped: true },
  ]);
  await app.open("cut");
  await app.sees("So far very we");
  expect(allHere("main strong").map(({ textContent }) => textContent)).toEqual(["very we"]);
});

it("says why an agent has failed while its thread was open, and keeps what is being written", async () => {
  app.say("failed", "running", [user("Work.")]);
  await app.open("failed");
  await app.button("Stop");
  await app.write("Then do");
  app.say("failed", "failed", [
    { _tag: "Assistant", text: "", thinking: "", toolCalls: [], error: "The key is wrong" },
  ]);
  await app.sees("The key is wrong");
  await app.button("Send");
  expect(app.written()).toBe("Then do");
});

it("loses the tab of a thread that is settled on another page", async () => {
  app.say("closed", "idle", [user("First."), agent("Answer to it.")]);
  await app.open("closed");
  await app.press("Fork from this answer");
  await app.comesTo("Fork of closed");
  expect(app.tabs()).toEqual(["closed", "Fork of closed"]);
  app.close("closed");
  await app.until("one tab", () => app.tabs().length === 1);
  expect(app.tabs()).toEqual(["Fork of closed"]);
});

const timeouts = () => document.querySelector("main")?.textContent.match(/Connection timeout/g);

it("shows one provider message and keeps it before Continue while the next attempt is pending", async () => {
  const name = "again";
  const fault = {
    _tag: "Assistant",
    text: "",
    thinking: "",
    toolCalls: [],
    error: 'gateway API error (503): {"message":"Connection timeout"}',
  } as const;
  app.say(name, "failed", [user("Work."), fault]);
  await app.open(name);
  await app.sees("Connection timeout");
  expect(timeouts()).toHaveLength(1);

  await app.press("Continue");
  app.say(name, "running", [{ _tag: "Restart", calls: [], said: [], after: "failed" }, fault]);
  await app.sees("Thinking");
  await app.sees("You asked the agent to continue");
  expect(timeouts()).toHaveLength(1);
  expect(document.querySelector("main")?.textContent).toMatch(/Connection timeout.*You asked the agent to continue/s);

  app.say(name, "failed", []);
  await app.button("Continue");
  expect(timeouts()).toHaveLength(2);

  await app.press("Continue");
  app.say(name, "idle", [{ _tag: "Restart", calls: [], said: [], after: "failed" }, fault, agent("Finished.")]);
  await app.sees("Finished.");
  expect(timeouts()).toHaveLength(2);
});

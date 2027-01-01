import { agent, allHere, calls, openApp, saidNext, user } from "./app.ts";

import { MadeLevelId } from "@loft/domain/LevelId";
import { RequestId } from "@loft/domain/Request";
import type { Action } from "@loft/domain/Access";
import { CallId } from "@loft/domain/CallId";
import { Rejected } from "@loft/domain/error";
import type { Ask, LeaveAnswer } from "@loft/domain/Request";
import { ThreadId } from "@loft/domain/Thread";
import { flushSync } from "react-dom";
import { afterEach, beforeAll, beforeEach, expect, it } from "vite-plus/test";

import { coding } from "./runningPlugin.ts";
import { Refused } from "./standInServer.ts";

// What a person does in a conversation, in the whole app.

const development = {
  id: MadeLevelId.make("12345678-4321-4987-8234-123456789012"),
  name: "Development access",
  lines: [],
  replacedBy: null,
};

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(
    [
      "sent",
      "broken off",
      "without a connection",
      "refused",
      "allowed",
      "allowed by keys",
      "allowed for longer",
      "never at all",
      "new level",
      "existing level",
      "always asked",
      "declined",
      "allowed by itself",
      "allowed for another",
      "allowed by what is set",
      "asked elsewhere",
      "not that",
      "taken back",
      "left open",
      "asked",
      "left to it",
      "secret",
      "waited for",
      "cut off",
      "on a host",
      "on another host",
    ],
    (server) => {
      server.answer("settings.get", () => ({ hiddenLevels: ["ask"], levelOrder: ["work", development.id, "read"] }));
      server.answer("levels.list", () => [
        development,
        ...[1, 2, 3].map((n) => ({
          lines: [],
          replacedBy: null,
          id: MadeLevelId.make(`12345678-4321-4987-8234-12345678902${n}`),
          name: `Level ${n}`,
        })),
      ]);
    },
  );
});
beforeEach(() => {
  app.server.answer("threads.send", app.take);
  app.server.answer("requests.answer", app.settle);
});
afterEach(() => {
  const { unknown } = app.server;
  if (unknown.size > 0) {
    throw new Error(`The stand-in has no answer to ${[...unknown].join(", ")}`);
  }
});

const sentTo = (name: string) => app.server.asked("threads.send").filter(({ threadId }) => threadId === name);
const answersTo = (name: string) =>
  app.server.asked("requests.answer").filter(({ requestId }) => requestId === `${name} call`);

/** Opens a thread whose agent waits for the person with this. */
async function asks(name: string, ask: Ask) {
  app.say(name, "running", [user("Publish it"), calls("call", "publish", {})]);
  app.ask(name, "call", ask);
  await app.open(name);
}

it("sends a message, and shows it once from then on", async () => {
  app.say("sent", "idle", [user("Hello there"), agent("Tides are fine")]);
  await app.open("sent");
  await app.sees("Tides are fine");
  await app.write("When is high water?");
  app.send();
  await app.sees("When is high water?");
  expect(app.written()).toBe("");
  app.say("sent", "idle", [agent("At noon")]);
  await app.sees("At noon");
  expect(app.count("When is high water?")).toBe(1);
  expect(sentTo("sent").map(({ message }) => message.text)).toEqual(["When is high water?"]);
});

it("sends a message again when the connection broke before the answer, as the same one", async () => {
  await app.open("broken off");
  app.server.answer("threads.send", (asked) => {
    app.take(asked);
    if (sentTo("broken off").length === 1) {
      app.server.lose();
    }
  });
  await app.write("Is it there?");
  app.send();
  await app.until("the message a second time", () => sentTo("broken off").length === 2);
  app.say("broken off", "idle", [agent("It is")]);
  await app.sees("It is");
  const [first, second] = sentTo("broken off");
  expect(second).toEqual(first);
  expect(app.count("Is it there?")).toBe(1);
  expect(app.written()).toBe("");
  expect(app.count("Couldn't send")).toBe(0);
});

it("gives a message back that the server refuses, and says why", async () => {
  await app.open("refused");
  app.server.answer("threads.send", () => {
    throw new Refused(new Rejected({ reason: { _tag: "Unavailable" }, detail: "The model is gone" }));
  });
  await app.write("Any news?");
  app.send();
  await app.sees("Couldn't send your message");
  await app.sees("The model is gone");
  await app.until("the message in its field again", () => app.written() === "Any news?");
  expect(app.count("Any news?")).toBe(1);
});

const action: Action = { kind: "tool.call", target: "harbor/publish", detail: "Version 2" };

/** Which policy has it asked, and that a yes for longer counts. */
const askedBy: Extract<Ask, { readonly _tag: "Approval" }>["asked"] = {
  by: [{ kind: "policy", name: "Careful" }],
  lines: [{ _tag: "Tools", category: "write" }],
  chains: [
    [
      { _tag: "Tool", tool: "harbor/publish" },
      { _tag: "Set", set: "harbor", category: "write" },
      { _tag: "Tools", category: "write" },
    ],
  ],
  steps: [[{ _tag: "Tool", tool: "harbor/publish" }], [{ _tag: "Set", set: "harbor", category: "write" }]],
};

it("allows something once", async () => {
  await asks("allowed", { _tag: "Approval", action });
  await app.press("Allow");
  await app.sees("by you");
  expect(app.count("For longer…")).toBe(0);
  expect(answersTo("allowed").map(({ answer }) => answer)).toEqual([{ _tag: "Approved" }]);
});

/** Chooses something else in the sentence of a card. */
const say = async (said: string, instead: string, search?: string) => {
  await app.press(said);
  if (search !== undefined) {
    await app.until("levels", () =>
      allHere("[role=menuitemradio]").some((one) => one.textContent === "Copy Standard…"),
    );
    const choices = allHere("[role=menuitemradio]").map((item) => item.textContent);
    expect(choices).not.toContain("Copy Ask first…");
    const first = choices.indexOf("Copy Standard…");
    expect(choices.slice(first, first + 3)).toEqual(["Copy Standard…", "Development access", "Copy Read only…"]);

    await app.fill("Search places and levels", search);
    await app.misses("Copy Standard…");
  }
  const item = () =>
    [...document.querySelectorAll<HTMLElement>("[role=menuitemradio]")].find((one) => one.textContent === instead);
  await app.until(instead, () => item() !== undefined);
  flushSync(() => {
    item()?.click();
  });
};

it("allows by a number and Enter, but not while the message field has the focus", async () => {
  await asks("allowed by keys", { _tag: "Approval", action, asked: askedBy });
  const reads = app.server.asked("settings.get").length;
  await app.sees("“Careful” asks before tools that write");
  app.focusMessage();
  expect(app.key("1")).toBe(false);
  app.key("Enter");
  app.leaveField();
  expect(app.key("1")).toBe(true);
  // The number has only chosen, or there would be nothing left to send.
  expect(app.key("Enter")).toBe(true);
  await app.sees("by you");
  expect(answersTo("allowed by keys").map(({ answer }) => answer)).toEqual([{ _tag: "Approved" }]);
  expect(app.server.asked("settings.get")).toHaveLength(reads);
});

it("allows on a level straight from the list of places", async () => {
  await asks("existing level", { _tag: "Approval", action, asked: askedBy });
  await app.press("For longer…");
  await say("Where: in existing level", "Development access", "dev access");
  await app.button("Where: on Development access");
  expect(allHere('[aria-label^="How long:"], [aria-label="Name of copy"]')).toHaveLength(0);
  expect(answersTo("existing level")).toHaveLength(0);
  app.server.answer("settings.get", () => ({ hiddenLevels: [development.id, "ask"], level: "read" }));
  app.server.tell("changes.watch", [["settings"]]);
  await app.button("Model: Echo, permission level Read only");
  expect((await app.button("Allow")).matches(":disabled")).toBe(false);
  await app.press("Allow");
  await app.sees("by you");
  expect(answersTo("existing level")[0]?.level).toEqual({
    source: development,
    things: [{ _tag: "Tool", tool: "harbor/publish" }],
  });
});

it("declines and puts Never on a copy of Standard, not in the answer", async () => {
  await asks("new level", { _tag: "Approval", action, asked: askedBy });
  await app.press("Decline…");
  await app.fill("What to do instead", "Only tell me");
  await app.press("For longer…");
  await say("Where: in new level", "Copy Standard…");
  expect(allHere('[aria-label^="How long:"]')).toHaveLength(0);

  await app.button("Where: on a copy of Standard");
  expect((await app.button("Decline")).matches(":disabled")).toBe(true);
  const field = await app.fill("Name of copy", "Careful");
  expect(app.key("Enter", { on: field })).toBe(true);

  for (const name of ["Hide original from pickers", "Make copy the default"]) {
    const toggle = allHere("[role=switch]").find((item) => item.closest("label")?.textContent === name);
    expect(toggle?.getAttribute("aria-checked")).toBe("false");
    flushSync(() => {
      toggle?.closest("label")?.querySelector("input")?.click();
    });
    expect(toggle?.getAttribute("aria-checked")).toBe("true");
  }

  expect(document.body.textContent).toContain("Threads using the global default switch to the copy.");
  await app.press("Decline");
  await app.sees("Not allowed");

  const [sent] = answersTo("new level");
  expect(sent?.answer).toEqual({ _tag: "Declined", note: "Only tell me" });
  expect(sent?.level).toMatchObject({
    source: { id: "work" },
    copy: "Careful",
    hideOriginal: "work",
    makeDefault: true,
    things: [{ _tag: "Tool", tool: "harbor/publish" }],
  });
});

it("allows for longer by a sentence, and offers next what was chosen last", async () => {
  await asks("allowed for longer", { _tag: "Approval", action, asked: askedBy });
  await app.press("For longer…");
  await app.button("Where: in allowed for longer");
  await app.button("How long: until tonight");
  await say("What: publish", "tools that write on harbor");
  await say("How long: until tonight", "for good");
  await app.press("Allow");
  await app.sees("by you, in allowed for longer for good");
  expect(answersTo("allowed for longer").map(({ answer }) => answer)).toEqual([
    {
      _tag: "Approved",
      longer: {
        things: [{ _tag: "Set", set: "harbor", category: "write" }],
        place: { _tag: "Project", projectId: "project of allowed for longer" },
        lasting: { _tag: "Good" },
      },
    },
  ]);

  await asks("never at all", { _tag: "Approval", action, asked: askedBy });
  await app.press("For longer…");
  await app.button("How long: for good");
  // A yes that was begun is no no.
  await app.press("Decline…");
  const isOpen = async () => (await app.button("For longer…")).getAttribute("aria-expanded");
  expect(await isOpen()).toBe("false");
  await app.press("For longer…");
  await say("Where: in never at all", "everywhere");
  await app.press("Decline");
  await app.sees("by you, everywhere for good");
});

it("offers nothing for longer where a policy always asks", async () => {
  await asks("always asked", { _tag: "Approval", action, asked: { ...askedBy, steps: [] } });
  await app.sees("“Careful” always asks before tools that write");
  expect(app.count("For longer…")).toBe(0);
  app.focusMessage();
});

it("declines with what to do instead", async () => {
  await asks("declined", { _tag: "Approval", action });
  await app.press("Decline…");
  await app.fill("What to do instead", "Only tell me");
  await app.press("Decline");
  await app.sees("Not allowed");
  expect(answersTo("declined").map(({ answer }) => answer)).toEqual([{ _tag: "Declined", note: "Only tell me" }]);
});

/** The row of what was allowed or not, by the words that it begins with. */
const leave = (word: "Allowed" | "Not allowed") =>
  allHere("[aria-expanded]").find((one) => one.getAttribute("aria-label")?.startsWith(word) === true);
const openLeave = async (word: "Allowed" | "Not allowed") => {
  await app.until(`a row “${word}”`, () => leave(word) !== undefined);
  flushSync(() => {
    leave(word)?.click();
  });
};

type Approver = NonNullable<LeaveAnswer["approver"]>;
/** Opens a thread in which an approver allowed a call. That is folded with the steps of its turn. */
const wasAllowedBy = async (name: string, approver: Approver) => {
  const published = {
    _tag: "ToolResult",
    callId: CallId.make("call"),
    name: "publish",
    text: "It is out",
    isError: false,
  } as const;
  app.say(name, "idle", [user("Publish it"), calls("call", "publish", { version: "2" }), published, agent("Done")]);
  app.ask(name, "call", { _tag: "Approval", action, asked: askedBy });
  app.settle({ requestId: RequestId.make(`${name} call`), answer: { _tag: "Approved", approver } });
  await app.open(name);
  await app.sees("Done");
  expect(leave("Allowed")).toBeUndefined();
  flushSync(() => app.buttonsSaying(" step").at(-1)?.click());
  await openLeave("Allowed");
};

it("says what an approver allowed, and opens on all of it and why", async () => {
  await wasAllowedBy("allowed by itself", { name: "Small model", reason: "you asked to publish it" });
  expect(leave("Allowed")?.getAttribute("aria-label")).toContain("by the small model");
  await app.sees("Version 2");
  await app.sees("“Careful” asks before tools that write");
  await app.sees("you asked to publish it");
  // And from there to the call, which says it too.
  await app.press("Go to the call");
  await app.sees("Allowed by the small model · you asked to publish it");
});

it("leads from what an approver allowed to what the person had said, in another thread", async () => {
  app.say("asked elsewhere", "idle", [user("Publish it once it is green"), agent("I pass it on")]);
  const by = { threadId: ThreadId.make("asked elsewhere"), position: 1 };
  await wasAllowedBy("allowed for another", { name: "Small model", reason: "you asked to publish it", by });
  await app.press("Go to your words");
  await app.sees("Publish it once it is green");
  // It is the other thread that is open now.
  expect(app.count("Go to your words")).toBe(0);
});

it("leads from what an approver allowed to what the person has set for it", async () => {
  const standing = { kind: "global", id: null, name: "Everywhere" } as const;
  app.server.tell("plugins.watch", [[{ ...coding, approver: "Small model" }]]);
  await wasAllowedBy("allowed by what is set", { name: "Small model", reason: "you have set that", standing });
  await app.press("Go to your words");
  await app.until("the field", () => document.querySelector("textarea[aria-label='Approver instructions']") !== null);
  expect(new URLSearchParams(window.location.search).get("settings")).toBe("permissions");
  window.history.back();
});

it("says that leave was revoked, in its row and inside", async () => {
  const name = "taken back";
  await asks(name, { _tag: "Approval", action, asked: askedBy });
  const things = askedBy.steps.flat().slice(0, 1);
  const longer = { things, place: { _tag: "Everywhere" }, lasting: { _tag: "Good" } } as const;
  app.settle({ requestId: RequestId.make(`${name} call`), answer: { _tag: "Approved", longer } });
  await openLeave("Allowed");
  await app.button("Revoke");
  expect(app.count("revoked")).toBe(0);
  await app.press("Revoke");
  await app.sees("everywhere for good · revoked");
  await app.sees("· revoked");
  await app.misses("Revoke");
  expect(leave("Allowed")?.getAttribute("aria-label")).toContain("revoked");
});

it("opens what is pressed as the person sees it, though it was left open elsewhere", async () => {
  const name = "left open";
  app.say(name, "idle", [user("Go"), calls("a", "tide", {}), agent("At noon")]);
  await app.open(name);
  await app.sees("At noon");
  const line = () => app.buttonsSaying(" step").at(-1);
  const isOpen = () => line()?.getAttribute("aria-expanded") === "true";
  const press = () => {
    flushSync(() => line()?.click());
  };
  await app.until("the line of the turn", () => line() !== undefined);
  press();
  await app.until("the work", isOpen);
  const opened = () =>
    app.server
      .asked("views.save")
      .flatMap(({ owner, values }) => values.map((value) => ({ owner, value })))
      .findLast(({ value }) => value.value?.includes("fold:") === true);
  await app.until("what is open to be saved", () => opened() !== undefined);
  press();
  await app.until("the turn folded", () => !isOpen());
  const saved = opened();
  // The server has it as another page left it. That moves nothing here, and a press does what it says.
  const { tab = "", key = "", value = null } = saved?.value ?? {};
  await app.until("that to be saved too", () => app.server.asked("views.save").at(-1)?.values.at(-1)?.value !== value);
  app.server.tell(
    "views.watch",
    [{ isAll: false, at: saidNext(), values: [{ tab, key, value }] }],
    ({ owner }) => owner === saved?.owner,
  );
  expect(isOpen()).toBe(false);
  press();
  await app.until("the work again", isOpen);
});

it("opens what a person declined, with what they said", async () => {
  const name = "not that";
  await asks(name, { _tag: "Approval", action });
  await app.press("Decline…");
  await app.fill("What to do instead", "Only tell me");
  await app.press("Decline");
  await openLeave("Not allowed");
  await app.sees("Only tell me");
  expect(app.count("Declined by")).toBe(1);
});

const QUESTIONS: Ask = {
  _tag: "Questions",
  isAwaited: true,
  questions: [
    {
      name: "Database",
      question: "Which database?",
      several: false,
      choices: [{ label: "SQLite" }, { label: "PostgreSQL" }, { label: "None" }],
    },
    { name: "Name", question: "How is it called?", several: false, choices: [] },
  ],
};

it("answers questions one after the other, and sends all answers together", async () => {
  await asks("asked", QUESTIONS);
  await app.button("PostgreSQL");
  app.key("2");
  const field = await app.fill("How is it called?", "Harbor");
  app.key("Enter", { on: field });
  await app.misses("You decide");
  expect(answersTo("asked").map(({ answer }) => answer)).toEqual([
    { _tag: "Said", said: [{ chosen: ["PostgreSQL"] }, { chosen: [], words: "Harbor" }] },
  ]);
});

it("leaves questions to the agent", async () => {
  await asks("left to it", QUESTIONS);
  await app.press("You decide");
  await app.sees("You left it to the agent");
  expect(answersTo("left to it").map(({ answer }) => answer)).toEqual([{ _tag: "YouDecide" }]);
});

it("gives a secret by its button only, and has its value nowhere else", async () => {
  const value = "tide-4711";
  await asks("secret", { _tag: "Credential", kind: "secret", purpose: "To publish", service: "Harbor" });
  await app.fill("Value", value);
  app.leaveField();
  expect(app.key("1")).toBe(false);
  expect(app.key("Enter")).toBe(false);
  // What is not sent yet is kept as the page goes, and this is no part of it.
  await app.write("Tag it after that");
  window.dispatchEvent(new Event("pagehide"));
  await app.until("the draft at the server", () =>
    JSON.stringify(app.server.asked("views.save")).includes("Tag it after that"),
  );
  expect(answersTo("secret")).toEqual([]);
  await app.press("Give access");
  await app.sees("You gave the agent harbor-token");
  const all = answersTo("secret");
  expect(all).toHaveLength(1);
  const [given] = all;
  expect(given?.answer).toEqual({ _tag: "Given", ref: "loft/harbor-token" });
  expect(given?.credentials).toMatchObject([{ _tag: "New", name: "harbor-token", value: { value } }]);
  // Only in that one answer.
  expect(JSON.stringify(app.server.heard()).split(value)).toHaveLength(2);
  expect(JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)])).not.toContain(value);
  expect(app.count(value)).toBe(0);
  const fields = [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")];
  expect(fields.filter((field) => field.value.includes(value))).toEqual([]);
});

it("shows what the agent did not get before it was stopped, and gives it back to be written anew", async () => {
  app.say("waited for", "stopped", [user("Tell me of tides"), agent("They come and")]);
  app.hold("waited for", "The harbor is Tidewatch");
  await app.open("waited for");
  await app.sees("The harbor is Tidewatch");
  await app.write("And quickly");
  await app.press("Take back");
  await app.until("the message in its field", () => app.written().includes("The harbor is Tidewatch"));
  await app.until("no message that waits", () => app.server.asked("threads.takeBack").length === 1);
  expect(app.written()).toContain("And quickly");
  await app.until("its end in the thread", () => app.count("The harbor is Tidewatch") === 1);
});

it("says of an answer that was cut off that it was, also once more is said", async () => {
  app.say("cut off", "stopped", [user("Tell me of tides"), agent("They come and")]);
  await app.open("cut off");
  await app.sees("Run interrupted");
  app.say("cut off", "idle", [user("And now?"), agent("High water is at noon")]);
  await app.sees("High water is at noon");
  await app.sees("Stopped after");
  expect(app.count("Run interrupted")).toBe(0);
});

it("offers to trust a host that stopped the agent, where that is said, and says it no more once it is done", async () => {
  app.workOn("on a host", "harbor");
  await app.open("on a host");
  app.say("on a host", "idle", [
    user("Look there"),
    calls("look", "bash", { command: "ls" }),
    {
      _tag: "ToolResult",
      callId: CallId.make("look"),
      name: "bash",
      text: "Its key is not trusted yet",
      isError: true,
      untrusted: "harbor",
    },
    agent("I cannot reach it"),
  ]);
  await app.sees("harbor: host key not trusted yet");
  await app.press("Trust…");
  await app.until("its fingerprint", () => document.body.textContent.includes("SHA256:of-the-host"));
  await app.press("Trust and connect");
  await app.until("the connection", () => document.body.textContent.includes("Connected: linux"));
  await app.press("Done");
  await app.misses("host key not trusted yet");
  expect(app.server.asked("environments.trustHostKey")).toMatchObject([{ environmentId: "harbor", lines: ["a line"] }]);
});

it("offers it no more once the host was trusted in another window", async () => {
  app.workOn("on another host", "quay");
  await app.open("on another host");
  app.say("on another host", "idle", [
    user("Look there"),
    calls("look there", "bash", { command: "ls" }),
    {
      _tag: "ToolResult",
      callId: CallId.make("look there"),
      name: "bash",
      text: "Its key is not trusted yet",
      isError: true,
      untrusted: "quay",
    },
  ]);
  await app.sees("quay: host key not trusted yet");
  app.trust("quay");
  await app.misses("host key not trusted yet");
  expect(app.server.asked("environments.trustHostKey", ({ environmentId }) => environmentId === "quay")).toEqual([]);
});

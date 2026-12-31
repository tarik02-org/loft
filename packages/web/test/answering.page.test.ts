import { allHere, calls, openApp, user } from "./app.ts";

import type { Ask } from "@loft/domain/Request";
import { stays } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import { flushSync } from "react-dom";
import { afterEach, beforeAll, expect, it, vi } from "vite-plus/test";

// The cards on which a person decides: what they press and what comes of it stay the same, whatever changes meanwhile.

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp([
    "moved",
    "above it",
    "no after all",
    "by its row",
    "said no",
    "hardly seen",
    "on its way",
    "beside",
    "scrolled",
    "told",
    "cut short",
    "several",
    "in words",
    "two of them",
  ]);
});
afterEach(() => {
  vi.unstubAllGlobals();
  const { unknown } = app.server;
  if (unknown.size > 0) {
    throw new Error(`The stand-in has no answer to ${[...unknown].join(", ")}`);
  }
});

const answersTo = (name: string) =>
  app.server
    .asked("requests.answer")
    .filter(({ requestId }) => requestId.startsWith(`${name} `))
    .map(({ answer }) => answer);
async function asks(name: string, ask: Ask) {
  app.say(name, "running", [user("Go on"), calls("call", "ask", {})]);
  app.ask(name, "call", ask);
  await app.open(name);
}

const asked = {
  by: [{ kind: "basics", name: "Basics" }],
  lines: [{ _tag: "Tools", category: "dangerous" }],
  steps: [[{ _tag: "Tool", tool: "harbor/publish" }]],
} as const;

it("sends what was chosen by a number after a click beside the answers", async () => {
  await asks("beside", { _tag: "Approval", action: { kind: "equipment.take", target: "harbor", detail: "" }, asked });
  await app.button("For longer…");
  app.leaveField();
  // Such a click gives the focus to the page of the tab.
  const page = allHere("main .dv-render-overlay[tabindex='-1']").find(({ style }) => style.visibility !== "hidden");
  page?.focus();
  expect(document.activeElement).toBe(page);
  expect(app.key("1")).toBe(true);
  expect(app.key("Enter")).toBe(true);
  await app.until("the answer", () => answersTo("beside").length === 1);
  expect(answersTo("beside")).toMatchObject([{ _tag: "Approved" }]);
});

it("has the keys answer what its agent waits for, and not an older one that it went on without", async () => {
  const ask: Ask = { _tag: "Approval", action: { kind: "equipment.take", target: "harbor", detail: "" }, asked };
  app.say("two of them", "running", [user("Go on"), calls("old", "ask", {}), calls("new", "ask", {})]);
  app.ask("two of them", "old", ask, { leftAt: 1 });
  app.ask("two of them", "new", ask);
  await app.open("two of them");
  await app.until("both cards", () => allHere("main form").length === 2);
  app.leaveField();
  await app.until("the key", () => app.key("1"));
  expect(app.key("Enter")).toBe(true);
  const given = () => app.server.asked("requests.answer").map(({ requestId }) => requestId);
  await app.until("the answer", () => given().some((id) => id.startsWith("two of them")));
  expect(given().filter((id) => id.startsWith("two of them"))).toEqual(["two of them new"]);
});

const YES_OR_NO: Ask = {
  _tag: "Questions",
  isAwaited: true,
  questions: [
    { name: "Key", question: "Is this the key?", several: false, choices: [{ label: "Yes" }, { label: "No" }] },
  ],
};

it("sends no answer from what lies beside the refusal", async () => {
  await asks("no after all", YES_OR_NO);
  await app.press("Decline…");
  const instead = await app.fill("What to do instead", "Ask Mira");
  await app.press("Yes");
  const words = await app.fill("Something else", "It is");
  app.key("Enter", { on: words });
  expect(answersTo("no after all")).toEqual([]);
  expect(instead.value).toBe("Ask Mira");
  await app.press("Decline");
  await app.until("the answer", () => answersTo("no after all").length > 0);
  expect(answersTo("no after all")).toEqual([{ _tag: "Declined", note: "Ask Mira" }]);
});

it("has one write as the row for something else is pressed anywhere", async () => {
  await asks("by its row", YES_OR_NO);
  await app.sees("Is this the key?");
  flushSync(() => {
    allHere("main form [role=presentation]").at(-1)?.click();
  });
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Something else");
});

it("takes one of two for an answer once it is pressed", async () => {
  await asks("said no", YES_OR_NO);
  await app.press("No");
  await app.until("the answer", () => answersTo("said no").length > 0);
  expect(answersTo("said no")).toEqual([{ _tag: "Said", said: [{ chosen: ["No"] }] }]);
});

/** Says how much is in sight of what a card is answered with, as nothing has a place on this page. */
function watchSight(at: number) {
  let ratio = at;
  const all = new Set<() => void>();
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      readonly tell: () => void;
      constructor(told: IntersectionObserverCallback) {
        this.tell = () => {
          // SAFETY: that is all that whoever asks looks at.
          const entry = { intersectionRatio: ratio, boundingClientRect: { height: 32 } } as IntersectionObserverEntry;
          told([entry], this as never);
        };
      }
      observe() {
        all.add(this.tell);
        this.tell();
      }
      unobserve() {}
      disconnect() {
        all.delete(this.tell);
      }
    },
  );
  return (next: number) => {
    ratio = next;
    flushSync(() => {
      for (const tell of all) {
        tell();
      }
    });
  };
}
/** What says above the message field that something waits. */
const line = () => allHere("main button").find(({ textContent }) => textContent.startsWith("Allow the agent to"));
const cards = () => allHere("main form").filter((form) => form.textContent.includes("Allow the agent to"));
const PUBLISH: Ask = {
  _tag: "Approval",
  action: { kind: "tool.call", target: "harbor/publish", detail: "" },
  asked,
};

it("has one card, and a line above the message field while its answers are out of sight", async () => {
  const scrollTo = watchSight(1);
  const detail = JSON.stringify({ pull: "mira/harbour#7", body: "The lights go on" }, null, 2);
  await asks("scrolled", { _tag: "Approval", action: { kind: "tool.call", target: "pulls/update", detail } });
  await app.button("Allow");
  expect(line()).toBeUndefined();
  for (const [ratio, isSaid] of [
    [0.3, true],
    [0, true],
    [1, false],
    [0, true],
  ] as const) {
    scrollTo(ratio);
    await app.until(isSaid ? "the line" : "no line", () => (line() !== undefined) === isSaid);
    expect(cards()).toHaveLength(1);
  }
  expect(line()?.textContent).toContain("mira/harbour#7");
  // Nothing is answered there.
  expect(line()?.closest("form")).toBeNull();
});

const instead = () => allHere('main [aria-label="What to do instead"]').find((one) => one instanceof HTMLInputElement);

it("answers with a number only what is in sight, and keeps what was chosen and written", async () => {
  const scrollTo = watchSight(1);
  await asks("hardly seen", PUBLISH);
  await app.press("Decline…");
  await app.fill("What to do instead", "Ask Mira");
  await app.press("Back");
  scrollTo(0);
  await app.until("the line", () => line() !== undefined);
  app.leaveField();
  expect(app.key("1")).toBe(false);
  expect(answersTo("hardly seen")).toEqual([]);
  scrollTo(1);
  await app.until("no line", () => line() === undefined);
  expect(app.key("1")).toBe(true);
  expect(app.key("3")).toBe(true);
  expect(app.key("Enter")).toBe(true);
  await app.until("what was written", () => instead()?.value === "Ask Mira");
  await app.press("Decline");
  await app.until("the answer", () => answersTo("hardly seen").length > 0);
  expect(answersTo("hardly seen")).toEqual([{ _tag: "Declined", note: "Ask Mira" }]);
});

it("takes no key for a card that comes and is not in sight yet", async () => {
  watchSight(0);
  app.say("on its way", "running", [user("Go on"), calls("call", "ask", {})]);
  await app.open("on its way");
  await app.sees("Go on");
  // What comes right as a thread is opened was there before, and is not on its way.
  await Effect.runPromise(Effect.sync(cards).pipe(stays((all) => all.length === 0)));
  app.ask("on its way", "call", PUBLISH);
  await app.until("the card", () => cards().length === 1);
  app.leaveField();
  expect(app.key("1")).toBe(false);
  await app.until("the line", () => line() !== undefined);
  expect(app.key("1")).toBe(false);
  expect(answersTo("on its way")).toEqual([]);
});

it("says how many wait, and has the one last that the agent does not go on without", async () => {
  watchSight(0);
  await asks("several", PUBLISH);
  app.ask("several", "aside", {
    _tag: "Questions",
    isAwaited: false,
    questions: [{ name: "Lamp", question: "Is the lamp new?", several: false, choices: [] }],
  });
  await app.until("both", () => line()?.textContent.includes("1 of 2") === true);
  const titles = allHere("main form h3").map((title) => title.textContent);
  expect(titles).toEqual(["Is the lamp new?", "Allow the agent to call harbor/publish?"]);
});

/** What is said of a call, by the names of what it is given. */
const given = () =>
  allHere("main form [aria-label=Arguments] > div").map((row) => [
    row.querySelector("dt")?.textContent,
    row.querySelector("dd")?.textContent,
  ]);

it("says the arguments of a call in rows, with the lines of a text, and all of it as JSON at one press", async () => {
  const input = {
    repository: "mira/harbour",
    title: "Lights\u200b",
    body: "## What changes\n\n- The lights go on",
    draft: false,
    number: "7",
    labels: ["harbour", "night"],
    note: "",
  };
  const detail = JSON.stringify(input, null, 2);
  await asks("told", { _tag: "Approval", action: { kind: "tool.call", target: "pulls/open", detail } });
  await app.button("Allow");
  expect(given()).toEqual([
    ["repository", "mira/harbour"],
    ["title", "Lights⟨U+200B⟩"],
    ["body", "## What changes\n\n- The lights go on"],
    ["draft", "false"],
    // It is a text, and no number.
    ["number", '"7"'],
    ["labels", "harbournight"],
    ["note", '""'],
  ]);
  await app.press("Show JSON");
  expect(given()).toEqual([]);
  expect(app.count(detail.replace("\u200b", "⟨U+200B⟩"))).toBe(1);
});

it("says what is no whole JSON as it is", async () => {
  const detail = '{\n  "body": "The beginning… [34 more characters]';
  await asks("cut short", { _tag: "Approval", action: { kind: "tool.call", target: "pulls/open", detail } });
  await app.button("Allow");
  expect(given()).toEqual([]);
  expect(app.count(detail)).toBe(1);
});

it("takes no number for an answer where there is nothing to choose", async () => {
  watchSight(1);
  app.say("in words", "running", [user("Go on"), calls("call", "ask", {})]);
  app.ask("in words", "call", {
    _tag: "Questions",
    isAwaited: true,
    questions: [{ name: "Lamp", question: "What is the lamp called?", several: false, choices: [] }],
  });
  await app.open("in words");
  await app.sees("What is the lamp called?");
  app.focusMessage();
  expect(app.key("1")).toBe(false);
  app.leaveField();
  expect(app.key("1")).toBe(false);
});

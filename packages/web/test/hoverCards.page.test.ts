import { agent, openApp, user } from "./app.ts";
import { calls } from "./conversations.ts";

import { DEAF } from "@loft/client/finding/deaf";
import { RESTS } from "@loft/client/finding/hovering";
import { CallId } from "@loft/domain/CallId";
import { ThreadId } from "@loft/domain/Thread";
import type { Ask } from "@loft/domain/Request";
import { NOTHING_SPENT } from "@loft/domain/Usage";
import { flushSync } from "react-dom";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vite-plus/test";

// The card that comes beside a row of the sidebar as the pointer rests there: what it says, and what is pressed in it.

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp([
    "tides",
    "charts",
    "publishes",
    "long",
    "lamps",
    "failed",
    "facts",
    "buoys",
    "boats",
    "told",
    "kept",
  ]);
  app.say("charts", "idle", [user("When?"), agent("High water is at six.")]);
  await app.open("tides");
  await app.until("the sidebar", () => app.besides("Settle tides") !== undefined);
});

/** What the page goes by as it asks what time it is. */
let isLater = 0;
const now = performance.now.bind(performance);
beforeEach(() => {
  isLater = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now() + isLater);
});
afterEach(() => {
  vi.restoreAllMocks();
});

const NOTHING_USED = {
  context: null,
  window: null,
  dearerAbove: null,
  compactsAt: null,
  canCompact: false,
  sumsUpFirstFrom: null,
  total: NOTHING_SPENT,
  subagents: NOTHING_SPENT,
};
const card = () => document.querySelector<HTMLElement>("[data-hover-card]");
const says = () => card()?.textContent ?? "";
/** Without what is folded: that stays, to be measured, and is nothing to a person. */
const partOf = (part: string) => {
  const found = card()?.querySelector(`[data-card-${part}]`);
  return found?.closest("[inert]") === null ? found.textContent : "";
};
const pointAt = (target: Element | null | undefined) => {
  flushSync(() => {
    (target ?? document.body).dispatchEvent(
      new PointerEvent("pointermove", { bubbles: true, pointerType: "mouse", clientX: 5, clientY: 5 }),
    );
  });
};
/** Holds back what waits as long as a card does, until what this answers is called: a busy page may take longer. */
const holdCard = () => {
  const soon = globalThis.setTimeout;
  const held: Array<() => void> = [];
  vi.stubGlobal("setTimeout", (then: () => void, wait = 0) => (wait === RESTS ? held.push(then) : soon(then, wait)));
  return () => {
    vi.unstubAllGlobals();
    for (const then of held) {
      then();
    }
  };
};
const rowOf = (name: string) => document.querySelector(`[data-app-sidebar] [data-card="thread:${name}"]`);
const comesOf = async (name: string) => {
  if (card() !== null) {
    // One that the keyboard has opened stays as the pointer leaves.
    app.key("Escape");
  }
  pointAt(document.body);
  await app.until("no card", () => card() === null);
  pointAt(rowOf(name));
  await app.until(`the card of ${name}`, () => card()?.getAttribute("aria-label") === name);
};
const buttonOf = (label: string) =>
  [...(card()?.querySelectorAll<HTMLElement>("a, button") ?? [])].find(
    (one) => (one.getAttribute("aria-label") ?? one.textContent) === label,
  );
const isUnfolded = () => buttonOf("All facts")?.getAttribute("aria-expanded");
const steps = () => [...(card()?.querySelectorAll("[data-card-rest] ol li") ?? [])].map((one) => one.textContent);
const press = (label: string) => {
  flushSync(() => buttonOf(label)?.click());
};
const asks = (name: string, ask: Ask) => {
  app.say(name, "running", [user("Go on"), calls("call", "ask", {})]);
  app.ask(name, "call", ask);
};
const publishing = (detail: string): Ask => ({
  _tag: "Approval",
  action: { kind: "equipment.take", target: "harbor", detail },
});
const answers = () => app.server.asked("requests.answer").map(({ answer }) => answer);

it("says what its agent said last, which was asked for before it was there", async () => {
  const letCome = holdCard();
  pointAt(rowOf("charts"));
  await app.until("the request", () => app.server.asked("threads.card").length > 0);
  expect(card()).toBeNull();
  letCome();
  await app.until("the card", () => says().includes("High water is at six."));
  expect(app.server.asked("threads.card")).toEqual([{ threadId: "charts" }]);
  pointAt(document.body);
  await app.until("no card", () => card() === null);
  expect(RESTS).toBe(300);
});

it("lets a person allow a command that it shows whole, but not by a press that was meant for something else", async () => {
  asks("publishes", publishing("make publish"));
  await app.until("the question", () => rowOf("publishes")?.querySelector("[aria-label='Needs you']") !== null);
  await comesOf("publishes");
  expect(says()).toContain("make publish");
  press("Allow");
  expect(answers()).toEqual([]);
  isLater = DEAF;
  press("Allow");
  await app.until("the answer", () => answers().length === 1);
  // For this once, and nothing that nobody has said.
  expect(answers()).toEqual([{ _tag: "Approved" }]);
});

it("leads to the thread for a command that is longer than what it shows", async () => {
  asks("long", publishing("publish ".repeat(60)));
  await app.until("the question", () => rowOf("long")?.querySelector("[aria-label='Needs you']") !== null);
  await comesOf("long");
  expect(buttonOf("Allow")).toBeUndefined();
  expect(says()).not.toContain("publish publish");
  isLater = DEAF;
  press("Open");
  await app.comesTo("long");
  expect(card()).toBeNull();
  await app.open("tides");
});

it("sends the choice that is pressed", async () => {
  const before = answers().length;
  const choices = [{ label: "Red" }, { label: "Green" }];
  asks("lamps", {
    _tag: "Questions",
    questions: [{ name: "Lamp", question: "Which lamp?", choices, several: false }],
    isAwaited: true,
  });
  await app.until("the question", () => rowOf("lamps")?.querySelector("[aria-label='Needs you']") !== null);
  await comesOf("lamps");
  expect(says()).toContain("Which lamp?");
  isLater = DEAF;
  press("Green");
  await app.until("the answer", () => answers().length > before);
  expect(answers().at(-1)).toEqual({ _tag: "Said", said: [{ chosen: ["Green"] }] });
});

it("has an agent that failed try again", async () => {
  app.say("failed", "failed", [user("Go on")]);
  await comesOf("failed");
  await app.until("the retry button", () => buttonOf("Try again") !== undefined);
  isLater = DEAF;
  press("Try again");
  await app.until("the request", () => app.server.asked("threads.goOn").length === 1);
  expect(app.server.asked("threads.goOn")).toMatchObject([{ threadId: "failed" }]);
});

it("goes with Escape, and stays away until the pointer has left the row", async () => {
  await comesOf("charts");
  expect(app.key("Escape")).toBe(true);
  expect(card()).toBeNull();
  pointAt(rowOf("charts"));
  pointAt(rowOf("tides"));
  await app.until("the next card", () => card()?.getAttribute("aria-label") === "tides");
});

it("unfolds all facts with Space, and leaves Space to who writes", async () => {
  const startedBy = { threadId: ThreadId.make("tides"), callId: CallId.make("call"), isAwaited: true };
  app.know("charts", { startedBy });
  await comesOf("charts");
  app.focusMessage();
  expect(app.key(" ")).toBe(false);
  expect(isUnfolded()).toBe("false");
  app.leaveField();
  expect(app.key(" ")).toBe(true);
  expect(isUnfolded()).toBe("true");
});

it("is reached with the arrow keys from the row that has the focus", async () => {
  pointAt(document.body);
  await app.until("no card", () => card() === null);
  const link = rowOf("charts")?.querySelector<HTMLElement>("a");
  app.key("Tab");
  flushSync(() => link?.focus());
  await app.until("the card", () => card() !== null);
  app.key("ArrowRight", { on: link ?? null });
  expect(card()?.contains(document.activeElement)).toBe(true);
  app.key("ArrowLeft");
  expect(document.activeElement).toBe(link);
});

it("has a long answer as one text, without the blocks and pictures of it", async () => {
  const answer = [
    "Here is what I have:",
    "# Development",
    "- **Shell** for `make`",
    "- Files",
    "| Port | Height |\n| --- | --- |\n| Brest | 6.1 |",
    "```sh\nmake tides\nmake charts\n```",
    "![A chart](https://example.com/chart.png)",
    "See [the tables](https://example.com/tables).",
  ].join("\n\n");
  app.say("charts", "idle", [user("What do you have?"), agent(answer)]);
  await comesOf("charts");
  await app.until("the answer", () => says().includes("Development"));
  const words = says().replaceAll(/\s+/g, " ");
  expect(words).toContain(
    "Here is what I have: Development Shell for make Files Port Height Brest 6.1 make tides make charts A chart See the tables.",
  );
  expect(card()?.querySelector("h1, table, pre, img, p a")).toBeNull();
});

const saysAtSix = (isSentOut: boolean) => {
  app.server.answer("threads.card", () => ({
    said: { text: "At six.", isError: false, isSentOut },
    worksSince: null,
    calls: [],
    usage: NOTHING_USED,
  }));
};
const signOfChat = () => card()?.querySelector("[aria-label='To a chat']");

it("has a sign before what was said to a chat", async () => {
  saysAtSix(true);
  await comesOf("told");
  await app.until("the answer", () => says().includes("At six."));
  expect(signOfChat()?.closest(".running-text")?.textContent).toBe("At six.");
  saysAtSix(false);
  await comesOf("kept");
  await app.until("the answer", () => says().includes("At six."));
  expect(signOfChat()).toBeNull();
});

it("has no fact twice: the few that count go as all of them are there", async () => {
  app.server.answer("threads.card", () => ({
    said: null,
    worksSince: null,
    calls: [],
    usage: { ...NOTHING_USED, context: 3000, window: 100_000 },
  }));
  const shortFacts = () => partOf("counting");
  await comesOf("facts");
  await app.until("the short one", () => shortFacts().includes("3% full"));
  app.leaveField();
  app.key(" ");
  await app.until("all facts", () => isUnfolded() === "true");
  expect(shortFacts()).not.toContain("3% full");
  expect(partOf("facts")).toContain("3% full");
  app.key(" ");
  await app.until("the short one again", () => shortFacts().includes("3% full"));
});

it("says when a thread was last at work where nothing else is to be said of it", async () => {
  await comesOf("facts");
  expect(card()?.querySelector("[data-card-rest]")?.textContent).toContain("Last at work ");
});

/** Whichever agent it is, it works and has just called these. */
const works = (...names: ReadonlyArray<string>) => {
  app.server.answer("threads.card", () => ({
    said: null,
    worksSince: Date.now(),
    calls: names.map((name) => ({
      call: { callId: CallId.make(name), name: "bash", arguments: { command: name, description: name } },
      isDone: false,
    })),
    usage: NOTHING_USED,
  }));
};

it("has a line for each step of an agent at work also where these are known only after the card has opened", async () => {
  const comesLate = async (name: string) => {
    app.say(name, "running", [user("Go on")]);
    app.server.withhold("threads.card");
    await comesOf(name);
    await app.until("the way to stop it", () => buttonOf("Stop") !== undefined);
    expect(steps()).toEqual([]);
    works("one", "two");
    app.server.giveNow("threads.card");
    await app.until("both steps", () => steps().length === 2);
  };
  await comesLate("buoys");
  // Of this one it is known what its agent had said last as it rested.
  const said = { text: "All boats are in.", isError: false, isSentOut: false };
  app.server.answer("threads.card", () => ({ said, worksSince: null, calls: [], usage: NOTHING_USED }));
  await comesOf("boats");
  await app.until("what it had said", () => says().includes("All boats are in."));
  await comesLate("boats");
});

it("keeps the lines that an agent at work had as the card opened, with the newest step in the last one", async () => {
  app.say("tides", "running", [user("Go on")]);
  works("one", "two");
  // The server tells nobody of a step.
  await comesOf("tides");
  await app.until("both steps", () => steps().length === 2);
  works("one", "two", "three");
  await app.until("the newest", () => steps().at(-1)?.includes("three") === true);
  expect(steps()).toHaveLength(2);
  expect(steps()[0]).toContain("two");
  works("four");
  await app.until("another turn", () => steps().at(-1)?.includes("four") === true);
  expect(steps()).toHaveLength(1);
  expect(buttonOf("Stop")).toBeDefined();
});

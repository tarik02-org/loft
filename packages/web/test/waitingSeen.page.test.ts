import { expect, it, vi } from "vite-plus/test";

import { agent, calls, openApp, user } from "./app.ts";

// Two pages of the same person at one server. A message that no agent has taken is in both, whichever it was sent from.

const NAMES = ["tides", "charts", "lights", "piers", "harbors", "buoys"];
const TEXT = "When is high water?";

const root = () => document.querySelector<HTMLElement>("#root");
const here = await openApp(NAMES);
// What it loads only later would come from the other one.
await here.open("tides");
const first = root();
first?.removeAttribute("id");
vi.resetModules();
const there = await openApp(NAMES, undefined, here);
const second = root();

/** Only one of them is looked at at a time, as what looks for something finds it in all that is shown. */
const at = <Page>(page: Page): Page => {
  for (const [element, isIt] of [
    [first, page === here],
    [second, page === there],
  ] as const) {
    if (element !== null) {
      element.style.display = isIt ? "" : "none";
    }
  }
  return page;
};
/** Opens a thread in both. */
const openBoth = async (name: string) => {
  await at(there).open(name);
  await at(here).open(name);
};
const send = async (name: string, text = TEXT) => {
  await openBoth(name);
  await here.write(text);
  here.send();
};
/** How often it is on each page, once it is there. */
const counted = async (text = TEXT) => {
  const counts: Array<number> = [];
  for (const page of [here, there]) {
    await at(page).sees(text);
    counts.push(page.count(text));
  }
  return counts;
};
const marked = async (isMarked: boolean) => {
  for (const page of [here, there]) {
    await (isMarked ? at(page).sees("Waits") : at(page).misses("Waits"));
  }
};

it("is seen on both at once, marked as waiting, and is the same message once the agent has it", async () => {
  here.slowDown("tides");
  await send("tides");
  expect(await counted()).toEqual([1, 1]);
  await marked(true);
  const row = at(there).rowSaying(TEXT);
  expect(row).toBeDefined();
  here.takeAll("tides");
  await marked(false);
  expect(await counted()).toEqual([1, 1]);
  // The very same thing on the page: another one would be seen to go and to come.
  expect(at(there).rowSaying(TEXT)).toBe(row);
});

it("is never twice there, nor away in between, while the server says that it was taken", async () => {
  here.slowDown("charts");
  await send("charts");
  await marked(true);
  const counts = new Set<number>();
  const watching = new MutationObserver(() => counts.add(there.count(TEXT)));
  at(there);
  watching.observe(document.body, { childList: true, subtree: true, characterData: true });
  here.takeAll("charts", "running", agent("I look at the table"));
  await there.sees("I look at the table");
  watching.disconnect();
  expect([...counts]).toEqual([1]);
});

it("is there for who opens the thread later, and for who was away", async () => {
  here.slowDown("lights");
  await at(here).open("lights");
  await here.write(TEXT);
  here.send();
  await here.sees("Waits");
  await at(there).open("lights");
  expect(await counted()).toEqual([1, 1]);
  here.server.isAway = true;
  here.server.lose();
  here.takeAll("lights", "idle", agent("At noon"));
  here.server.isAway = false;
  await at(there).sees("At noon");
  await marked(false);
  expect(await counted()).toEqual([1, 1]);
});

it("is given back on the other page once the agent was stopped before it, and is gone from both", async () => {
  here.say("piers", "running", [user("Go"), calls("a", "tide", {})]);
  here.slowDown("piers");
  await send("piers");
  await marked(true);
  // Nobody can take it back while it is on its way.
  expect(at(there).buttonsSaying("Take back")).toEqual([]);
  here.stopBefore("piers");
  await at(there).press("Take back");
  await there.until("the message in its field", () => there.written().includes(TEXT));
  await at(here).misses(TEXT);
  await marked(false);
});

it("says what became of it where the agent could not begin", async () => {
  // Without one the app says first that its plugin is not there.
  here.know("harbors", { engine: null });
  here.slowDown("harbors");
  await send("harbors");
  await marked(true);
  here.takeAll("harbors", "failed", { _tag: "Failure", text: "Its tools did not come" });
  for (const page of [here, there]) {
    await at(page).sees("Its tools did not come");
  }
  await marked(false);
  expect(await counted()).toEqual([1, 1]);
});

it("is seen also where somebody else wrote it in a chat", async () => {
  await openBoth("buoys");
  here.wait("buoys", {
    id: "theirs",
    at: Date.now(),
    content: user("Which buoy is it?", {
      from: "outside",
      writer: { service: "telegram", place: "pier", id: "ada", name: "Ada" },
      sentAs: "chat:1",
    }),
  });
  expect(await counted("Which buoy is it?")).toEqual([1, 1]);
  await marked(true);
  here.takeAll("buoys");
  await marked(false);
  expect(await counted("Which buoy is it?")).toEqual([1, 1]);
});

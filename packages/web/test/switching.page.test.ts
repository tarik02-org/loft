import { agent, allHere, oneHere, openApp, user } from "./app.ts";

import { holdLimits } from "./limits.ts";

import { waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import { beforeAll, expect, it } from "vite-plus/test";

// From one project to another: nobody sees an empty page on the way, and what was open lately is as it was left.

const NAMES = ["tides", "harbour", "lights", "ferries", "piers", "buoys", "reefs", "cranes", "sluices", "docks"];
const saidIn = (name: string) => `All about ${name}`;
const goTo = (name: string) => {
  window.history.pushState(null, "", `/threads/${name}`);
};
/** What a person can read of the conversations now. */
const shown = () =>
  allHere("main [data-anchor]")
    .map(({ textContent }) => textContent)
    .join(" ");
/** Also those that are not shown. */
const made = () => document.querySelectorAll("main [data-dock]").length;

/** Also one of a project that is not shown. */
const menu = () => document.querySelector("[role=menu][data-open]");
const search = () => oneHere("[role=dialog] input[role=combobox]");

type App = Awaited<ReturnType<typeof openApp>>;
let app: App;
beforeAll(async () => {
  app = await openApp(NAMES);
  for (const name of NAMES) {
    app.say(name, "idle", [user("What do we know?"), agent(saidIn(name))]);
  }
}, 60_000);
const open = async (name: string) => {
  goTo(name);
  await app.until(`what is said in ${name}`, () => shown().includes(saidIn(name)));
};

it("shows a project that was open before in one step, with what was written there and all that was drawn", async () => {
  await open("tides");
  await app.comesTo("tides");
  await app.write("half a word");
  const drawn = allHere("main [data-anchor]")[0];
  await open("harbour");
  await app.comesTo("harbour");
  expect(app.written()).toBe("");

  const gaps: Array<string> = [];
  const watch = new MutationObserver(() => {
    if (!shown().includes("All about")) {
      gaps.push(window.location.pathname);
    }
  });
  watch.observe(document.body, { childList: true, subtree: true, attributes: true });
  await open("tides");
  expect(app.written()).toBe("half a word");
  expect(allHere("main [data-anchor]")[0]).toBe(drawn);
  await open("harbour");
  await open("tides");
  watch.disconnect();
  expect(gaps).toEqual([]);
});

it("leaves what is there until another project can be drawn, and shows the outline of that if it takes long", async () => {
  await open("tides");
  app.server.withhold("threads.events");
  const goOn = holdLimits();
  goTo("lights");
  await Effect.runPromise(waitUntil("three projects", (count: number) => count === 3)(Effect.sync(made)));
  expect(shown()).toContain(saidIn("tides"));
  goOn();
  await app.until("its outline", () => allHere("main [data-coming]").length > 0);
  expect(shown()).not.toContain(saidIn("tides"));

  app.server.answerAgain("threads.events");
  await open("tides");
});

it("goes on with a project that was just left, where nobody sees it", async () => {
  await open("ferries");
  await open("tides");
  app.say("ferries", "idle", [user("What do we know?"), agent(saidIn("ferries")), user("And?"), agent("One is late")]);
  await app.until("what is new there", () => document.body.textContent.includes("One is late"));
  expect(shown()).toContain(saidIn("tides"));
  expect(shown()).not.toContain("One is late");
  expect(window.location.pathname).toBe("/threads/tides");
});

it("hears nothing of a project that others were opened after, and what was said there once it is shown again", async () => {
  await open("harbour");
  for (const name of ["reefs", "cranes", "sluices", "tides"]) {
    await open(name);
  }
  await app.until(
    "it to sleep",
    () => app.server.followers("threads.events", ({ threadId }) => threadId === "harbour") === 0,
  );
  const asked = app.server.asked("threads.events", ({ threadId }) => threadId === "harbour").length;
  app.say("harbour", "idle", [user("What do we know?"), agent(saidIn("harbour")), user("And?"), agent("It is shut")]);
  app.say("tides", "idle", [user("What do we know?"), agent(saidIn("tides")), user("And?"), agent("They are high")]);
  await app.until("what is new here", () => shown().includes("They are high"));
  expect(document.body.textContent).not.toContain("It is shut");
  expect(app.server.asked("threads.events", ({ threadId }) => threadId === "harbour")).toHaveLength(asked);

  await open("harbour");
  await app.until("what is new there", () => shown().includes("It is shut"));
});

it("leaves the keys to the project that is shown, also where a menu was open in the one before", async () => {
  await open("harbour");
  await app.press("Attach");
  await app.until("the menu", () => menu() !== null);
  await open("tides");
  expect(menu()?.checkVisibility() ?? false).toBe(false);
  app.key("k", { ctrlKey: true, on: document.body });
  await app.until("the search", () => search() !== null);
  app.key("Escape", { on: search() });
  await app.until("no search", () => search() === null);
});

it("keeps only the last few", async () => {
  // The lights were left before anything of them had come.
  for (const name of NAMES.filter((one) => one !== "lights")) {
    await open(name);
  }
  expect(made()).toBe(8);
  expect(document.body.textContent).not.toContain(saidIn("tides"));
});

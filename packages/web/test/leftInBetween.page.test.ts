import { WIDE, sizePage } from "./page.ts";
import { agent, openApp, user } from "./app.ts";
import { allKept, keptAs, leave, openAgain, openAway, partFromOthers, tellAll, threadsIn } from "./closed.ts";

import { stays } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import { IDBFactory } from "fake-indexeddb";
import { expect, it } from "vite-plus/test";

// A page that goes in the middle of something, and what the next one has of it.

// Pages from before go on, as other tabs do: each test looks at a thread of its own.
const NAMES = ["tides", "ferries", "lights", "harbour"];
const talk = (length: number) =>
  Array.from({ length }, (_, index) => [user(`Question ${index + 1}.`), agent(`Answer ${index + 1}.`)]).flat();

it("opens a thread where somebody was reading, from the device, and what came since moves nobody", async () => {
  sizePage(WIDE);
  const before = await openApp(NAMES, tellAll);
  before.say("tides", "idle", talk(40));
  await before.open("tides");
  await before.comesIntoSight("Answer 40.");
  before.scrollTo(0.5);
  await before.comesIntoSight("Answer 22.");
  leave();
  await keptAs(
    "the thread, and where somebody was in it",
    (all) => threadsIn(all) === 1 && all.some((key) => key.startsWith("about/views")),
  );
  before.server.isAway = true;
  before.server.lose();

  const app = await openAway(NAMES);
  await app.open("tides");
  await app.comesIntoSight("Answer 22.");
  const [inSight, count] = [app.rowsInSight(), app.countRows()];
  app.say("tides", "idle", [...talk(40), user("One more."), agent("And its answer.")]);
  app.server.isAway = false;
  await app.until("the new rows", () => app.countRows() > count);
  expect(app.rowsInSight()).toEqual(inSight);
});

it("has the last words of a thread or those before them where the page goes while they are written", async () => {
  const before = await openAgain(NAMES, tellAll);
  before.say("ferries", "idle", talk(40));
  await before.open("ferries");
  await before.comesIntoSight("Answer 40.");
  leave();
  await keptAs("the thread on this device", (all) => threadsIn(all) === 2);
  before.say("ferries", "idle", [user("And tomorrow?"), agent("At one.")]);
  await before.comesIntoSight("At one.");
  leave();
  // What is on the device in this moment is all that the next page has.
  await partFromOthers();
  before.server.isAway = true;
  before.server.lose();

  const app = await openAway(NAMES);
  await app.open("ferries");
  await app.comesIntoSight(app.count("At one.") === 1 ? "At one." : "Answer 40.");
  expect(app.count("Answer 40.")).toBe(1);
  expect(app.count("And tomorrow?")).toBe(app.count("At one."));
});

it("writes nothing to the device any more that was about to be written as somebody is signed out", async () => {
  // Another tab writes for itself that somebody is signed in, until it has heard of it too.
  await partFromOthers();
  const app = await openAgain(NAMES, tellAll);
  app.say("lights", "idle", talk(2));
  await app.open("lights");
  await app.comesIntoSight("Answer 2.");
  app.say("lights", "idle", [user("The key?"), agent("Swordfish.")]);
  await app.comesIntoSight("Swordfish.");
  app.server.isSignedOut = true;
  app.server.lose();
  await app.until("the way in", () => document.body.textContent.includes("Sign in to Loft"));
  await keptAs("nothing on this device", (all) => all.length === 0);
  leave();
  expect(await Effect.runPromise(Effect.promise(allKept).pipe(stays((all) => all === "")))).toBe("");
});

it("leaves nothing of another tab that hears later that somebody is signed out", async () => {
  await partFromOthers();
  const other = await openAgain(NAMES, tellAll);
  other.say("harbour", "idle", talk(2));
  await other.open("harbour");
  await other.comesIntoSight("Answer 2.");
  const app = await openAgain(NAMES, tellAll);
  app.server.isSignedOut = true;
  app.server.lose();
  await app.until("the way in", () => document.body.textContent.includes("Sign in to Loft"));
  await keptAs("what the other tab writes, which has not heard of it", (all) => all.length > 0);
  other.server.lose();
  await keptAs("nothing on this device", (all) => all.length === 0);
  leave();
  expect(await Effect.runPromise(Effect.promise(allKept).pipe(stays((all) => all === "")))).toBe("");
});

it("asks the server where the device never answers", async () => {
  Object.assign(globalThis, { indexedDB: Object.assign(new IDBFactory(), { open: () => new EventTarget() }) });
  const app = await openAgain(NAMES, tellAll);
  app.say("harbour", "idle", talk(2));
  await app.open("harbour");
  await app.comesIntoSight("Answer 2.");
  expect(app.server.asked("threads.events", ({ threadId }) => threadId === "harbour")).not.toHaveLength(0);
});

import { PHONE, sizePage } from "./page.ts";
import { agent, calls, openApp, user } from "./app.ts";
import {
  allKept,
  keptAs,
  keptSaying,
  leave,
  openAgain,
  openAway,
  partFromOthers,
  tellAll,
  threadsIn,
} from "./closed.ts";

import { beforeAll, expect, it } from "vite-plus/test";
import { flushSync } from "react-dom";

// What this device has is there before the server has answered, and nobody can act on it as if it were so now.

const NAMES = ["tides", "harbour", "lights"];
const QUESTION = {
  _tag: "Questions" as const,
  isAwaited: true,
  questions: [
    { name: "Key", question: "Is this the key?", several: false, choices: [{ label: "Yes" }, { label: "No" }] },
  ],
};

const isWorking = () => document.querySelector("[aria-label=Working]") !== null;
const rows = () => [...document.querySelectorAll<HTMLElement>("section a")];
/** The words of the row that has these. */
const row = (text: string) => rows().find(({ textContent }) => textContent.includes(text));
const button = (name: string) =>
  [...document.querySelectorAll<HTMLElement>("button, [role=radio]")].find(
    ({ textContent }) => textContent.trim() === name,
  );
const press = (name: string) => {
  flushSync(() => button(name)?.click());
};
/** Whether the card is there. The list of threads has the question too. */
const isAsked = () => button("Send") !== undefined;
/** What a server knows by now. */
type App = Awaited<ReturnType<typeof openApp>>;
const goOn = (app: App) => {
  app.say("tides", "idle", [user("When is high water?"), agent("At noon")]);
  app.say("harbour", "running", [user("Which key?"), calls("call", "ask", {})]);
  app.ask("harbour", "call", QUESTION);
};

beforeAll(async () => {
  sizePage(PHONE);
  const app = await openApp(NAMES, tellAll);
  goOn(app);
  await app.touch("tides");
  await app.sees("At noon");
  await app.touch("Back");
  await app.touch("harbour");
  await app.until("the card", isAsked);
  await app.touch("Back");
  leave();
  await keptAs("both threads on this device", (all) => threadsIn(all) === 2);
  app.server.isAway = true;
  app.server.lose();
}, 60_000);

it("shows a thread as this device had it, and adds what was said since without drawing it anew", async () => {
  const app = await openAway(NAMES);
  goOn(app);
  app.say("tides", "idle", [user("Sure?"), agent("At one")]);
  await app.touch("tides");
  await app.sees("At noon");
  expect(app.count("At one")).toBe(0);
  const said = document.querySelector("[data-anchored-scroll] [data-anchor]");
  app.server.isAway = false;
  await app.sees("At one");
  expect(app.count("At noon")).toBe(1);
  expect(said?.isConnected).toBe(true);
  app.server.isAway = true;
  app.server.lose();
});

it("lets nobody answer a request before the server has said that it still waits, nor says that an agent works", async () => {
  const app = await openAway(NAMES);
  goOn(app);
  await app.until("the row", () => row("harbour") !== undefined);
  expect(isWorking()).toBe(false);
  await app.touch("harbour");
  await app.until("the card", isAsked);
  press("Yes");
  press("Send");
  await app.until("that it takes no press", () => button("Send")?.matches(":disabled") === true);
  app.server.isAway = false;
  await app.until("that it takes one", () => button("Send")?.matches(":disabled") === false);
  // What was pressed before is not sent now either.
  expect(app.server.asked("requests.answer")).toEqual([]);
  press("Send");
  await app.until("the answer", () => app.server.asked("requests.answer").length === 1);
  app.server.isAway = true;
  app.server.lose();
});

it("has nothing left of a thread that is gone, once the server says so", async () => {
  const app = await openAway(NAMES);
  goOn(app);
  await app.until("the row", () => row("tides") !== undefined);
  app.remove("tides");
  app.server.isAway = false;
  await app.until("no such row", () => row("tides") === undefined && row("harbour") !== undefined);
  await keptAs("the others alone", (all) => threadsIn(all) === 1);
  expect(await allKept()).not.toContain("At noon");
  app.server.isAway = true;
  app.server.lose();
});

it("shows nothing of a session whose time is over, and keeps nothing of it", async () => {
  const until = Date.now();
  const last = await openAgain(NAMES, (server) => {
    server.until = until;
  });
  await keptSaying(String(until));
  last.server.isAway = true;
  last.server.lose();
  await partFromOthers();
  const app = await openAway(NAMES);
  await keptAs("nothing on this device", (all) => all.length === 0);
  expect(rows()).toEqual([]);
  app.server.isSignedOut = true;
  app.server.isAway = false;
  await app.until("the way in", () => document.body.textContent.includes("Sign in to Loft"));
});

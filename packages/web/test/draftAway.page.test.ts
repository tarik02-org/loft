import { agent, openApp, saidNext, user } from "./app.ts";
import { allKept, keptAs, leave, openAway, tellAll, threadsIn } from "./closed.ts";

import { ProjectId } from "@loft/domain/Project";
import { markOf } from "@loft/domain/View";
import { expect, it } from "vite-plus/test";

// What becomes of a draft that the server has, once somebody goes on without a connection.

const NAMES = ["harbour"];
const HARBOUR = ProjectId.make("project of harbour");
type App = Awaited<ReturnType<typeof openApp>>;
const talk = (app: App) => {
  for (const name of NAMES) {
    app.say(name, "idle", [user("When is high water?"), agent(`Noon, at the ${name}`)]);
  }
};
const saysAnother = () => document.body.textContent.includes("Another draft exists");
/** Writes in harbour, and answers with what the server has then. */
const begin = async (app: App, text: string) => {
  await app.open("harbour");
  await app.write(text);
  const drafts = () =>
    app.server
      .asked("views.save", ({ owner }) => owner === HARBOUR)
      .flatMap(({ values }) => values.filter(({ value }) => value?.includes(text) === true));
  await app.until("the draft on the server", () => drafts().length > 0);
  return drafts().map(({ tab, key, value }) => ({ tab, key, value }));
};

it("goes on with what was added to a draft without a connection, once the page was loaded again", async () => {
  const before = await openApp(NAMES, tellAll);
  talk(before);
  const saved = await begin(before, "Take the boat out.");
  before.server.isAway = true;
  before.server.lose();
  await before.write(" And the dog.");
  const written = before.written();
  leave();
  await keptAs("the thread on this device", (all) => threadsIn(all) > 0);
  // Something secret may be in it.
  expect(await allKept()).not.toContain("Take the boat out");

  const app = await openAway(NAMES);
  talk(app);
  await app.open("harbour");
  await app.until("all of it", () => app.written() === written);
  expect(saysAnother()).toBe(false);

  const sent = () =>
    app.server
      .asked("views.save", ({ owner }) => owner === HARBOUR)
      .flatMap(({ values }) => values.filter(({ value }) => value?.includes("And the dog") === true));
  // The server has the older one until it hears of the newer.
  app.server.answer("views.watch", ({ owner }) => [
    {
      isAll: true,
      at: saidNext(),
      values: owner !== HARBOUR ? [] : sent().length === 0 ? saved : sent().slice(-1),
    },
  ]);
  app.server.isAway = false;
  await app.until("it on the server", () => sent().length > 0);
  // By this the server knows that it is no other one.
  expect(sent()[0]?.known).toContain(markOf(saved[0]?.value ?? null));
  expect(app.written()).toBe(written);
  expect(saysAnother()).toBe(false);
});

import { agent, saidNext, user } from "./app.ts";
import type { openApp } from "./app.ts";
import { keptAs, leave, openAgain, tellAll } from "./closed.ts";
import { holdLimits } from "./limits.ts";

import { ProjectId } from "@loft/domain/Project";
import { stays } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import { expect, it } from "vite-plus/test";

// This device keeps what a project looked like, and none of what was begun in it: only the server has that.

const NAMES = ["tides", "harbour"];
const [TIDES, HARBOUR] = [ProjectId.make("project of tides"), ProjectId.make("project of harbour")];
const BEGUN = "Take the boat out";
type App = Awaited<ReturnType<typeof openApp>>;
const talk = (app: App) => {
  for (const name of NAMES) {
    app.say(name, "idle", [user("When is high water?"), agent(`Noon, at the ${name}`)]);
  }
};
const askedFor = (app: App, projectId: ProjectId) =>
  app.server.asked("views.watch", ({ owner }) => owner === projectId).length > 0;
const behind = () => document.querySelector("main [data-dock].opacity-0 [contenteditable=true]");

/** A page that is in tides, once something was begun in harbour. The server does not say that before it is told to. */
const openedAgain = async () => {
  const before = await openAgain(NAMES, tellAll);
  talk(before);
  await before.open("harbour");
  expect(before.written()).toBe("");
  await before.write(BEGUN);
  const saved = () =>
    before.server.asked("views.save", ({ owner }) => owner === HARBOUR).flatMap(({ values }) => values);
  await before.until("the message on the server", () => saved().some(({ value }) => value?.includes(BEGUN) === true));
  const values = saved().map(({ tab, key, value }) => ({ tab, key, value }));
  await before.open("tides");
  leave();
  await keptAs("the project on this device", (all) => all.some((key) => /^about\/views.*harbour/.test(key)));

  const app = await openAgain(NAMES, () => undefined);
  talk(app);
  await app.open("tides");
  // It is there before the server is, and without that nothing is waited for.
  await app.until("the connection", () => askedFor(app, TIDES));
  const goOn = holdLimits();
  app.server.answer("views.watch", () => []);
  const sayAll = () => {
    app.server.tell("views.watch", [{ isAll: true, at: saidNext(), values }], ({ owner }) => owner === HARBOUR);
  };
  return { app, sayAll, goOn };
};

it("opens a project with the message that was begun there, and not with an empty field first", async () => {
  const { app, sayAll, goOn } = await openedAgain();
  window.history.pushState(null, "", "/threads/harbour");
  await app.until("the project, behind the one before", () => behind() !== null);
  await app.until("its views to be asked for", () => askedFor(app, HARBOUR));
  // Nothing is missing but what was begun there, and that is not known yet.
  const tabs = await Effect.runPromise(
    stays((all: string) => all.includes("tides"))(Effect.sync(() => app.tabs().join())),
  );
  expect(tabs).toContain("tides");
  sayAll();
  await app.comesTo("harbour");
  expect(app.written()).toBe(BEGUN);
  goOn();
});

it("asks for what was begun in a project as the press on its thread begins", async () => {
  const { app, sayAll, goOn } = await openedAgain();
  const link = document.querySelector<HTMLAnchorElement>('a[href="/threads/harbour"]');
  link?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
  await app.until("its views to be asked for", () => askedFor(app, HARBOUR));
  expect(window.location.pathname).toBe("/threads/tides");
  // The page of the project hears the same answer.
  sayAll();
  link?.click();
  await app.comesTo("harbour");
  expect(app.written()).toBe(BEGUN);
  goOn();
});

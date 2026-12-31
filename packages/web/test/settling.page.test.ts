import { openApp } from "./app.ts";
import { restsAtOnce } from "./restsAtOnce.ts";

import { ProjectId } from "@loft/domain/Project";
import type { Outcome } from "@loft/domain/ProjectOutcome";
import { SETTLE_AFTER_HOURS } from "@loft/domain/settling";
import { stays } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import { flushSync } from "react-dom";
import { beforeEach, expect, it } from "vite-plus/test";

// The way of a project out of the list, once its work is done.

restsAtOnce();
let outcomes: ReadonlyArray<Outcome> = [];
let hours: 0 | 1 | 24 = SETTLE_AFTER_HOURS;
const app = await openApp(["tides", "charts", "harbors", "lights"], (server) => {
  server.answer("projects.outcomes", () => outcomes);
  server.answer("settings.get", () => ({ settleDoneAfterHours: hours }));
});
const is = (all: typeof outcomes, after: typeof hours = SETTLE_AFTER_HOURS) => {
  outcomes = all;
  hours = after;
  app.server.tell("changes.watch", [["machines"], ["settings"]]);
};
const merged = (name: string): Outcome => ({
  _tag: "Done",
  projectId: ProjectId.make(`project of ${name}`),
  at: Date.now(),
  because: "#12 merged",
});

const nav = () => document.querySelector<HTMLElement>("nav[aria-label=Projects]");
const point = (type: "pointerover" | "pointerout") => {
  flushSync(() => {
    nav()?.dispatchEvent(new PointerEvent(type, { bubbles: true, relatedTarget: document.body }));
  });
};
/** The projects in the order of their rows. */
const rows = () =>
  [...(nav()?.querySelectorAll("button[aria-label^='Settle ']") ?? [])].map((button) =>
    button.getAttribute("aria-label")?.slice("Settle ".length),
  );
const says = (words: string) => nav()?.textContent.includes(words) === true;
/** The same of all of the page, with what is told for a while. */
const tells = (words: string) => document.body.textContent.includes(words);

beforeEach(async () => {
  point("pointerout");
  is([]);
  await app.open("charts");
  await app.until("all of them, with nothing said", () => rows().length === 4 && !says("#12"));
});

it("has one go down that is done, and can keep it", async () => {
  is([merged("tides")]);
  await app.until("what becomes of it", () => says("#12 merged · settles in"));
  await app.until("it to be the last", () => rows().at(-1) === "tides");
  app.besides("Keep open tides")?.click();
  await app.until("no word of it", () => !says("#12"));
  expect(app.server.asked("projects.update").at(-1)).toEqual({ projectId: "project of tides", settled: false });
});

it("says what is paused as somebody settles one where something is planned, and takes that back", async () => {
  const planned = { projectId: ProjectId.make("project of lights"), because: "Nightly is planned", isPlanned: true };
  is([merged("lights"), { _tag: "NotYet", ...planned }]);
  await app.until("why it stays", () => says("#12 merged · Nightly is planned"));
  app.besides("Settle lights")?.click();
  await app.until("what is paused", () => tells("Settled: lights · 1 automation paused"));
  await app.until("it to be gone", () => !rows().includes("lights"));
  [...document.querySelectorAll("button")].find(({ textContent }) => textContent === "Undo")?.click();
  await app.until("it again", () => rows().includes("lights"));
  expect(app.server.asked("projects.update").at(-1)).toEqual({ projectId: "project of lights", settled: false });
});

it("moves no row while the pointer is over the list, and lets it go after that", async () => {
  const before = rows();
  point("pointerover");
  is([merged("harbors")], 0);
  await app.until("its button", () => app.besides("Keep open harbors") !== undefined);
  const order = Effect.sync(() => rows().join());
  expect(await Effect.runPromise(order.pipe(stays((all) => all === before.join())))).toBe(before.join());
  point("pointerout");
  await app.until("it to be gone", () => !rows().includes("harbors"));
});

it("leaves the one that a person is in, and lets it go as they leave", async () => {
  const before = rows();
  is([merged("charts")], 0);
  await app.until("what becomes of it", () => says("#12 merged · settles soon"));
  const order = Effect.sync(() => rows().join());
  expect(await Effect.runPromise(order.pipe(stays((all) => all === before.join())))).toBe(before.join());
  await app.open("tides");
  await app.until("it to be gone", () => !rows().includes("charts"));
});

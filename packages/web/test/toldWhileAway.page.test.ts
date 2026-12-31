import { openApp } from "./app.ts";
import { dragOnto, placeRows } from "./sidebarRows.ts";

import { loft } from "@loft/client/connection/rpc";
import { ProjectId } from "@loft/domain/Project";
import { ask } from "@loft/plugin/host/ask";
import { afterAll, beforeAll, expect, it, vi } from "vite-plus/test";

// What could not be changed without the server is told while it is still away, and not once it is back.

const AWAY = "Loft's server isn't responding";

/** The half minute for which a request waits for a connection is over soon. What is read again waits for its next try. */
const waitOf = (after: number) => (after === 30_000 ? 2000 : [1000, 2000, 4000].includes(after) ? 600_000 : after);

const PINNED = ["tides", "charts", "piers"];
/** The pinned ones, from the top. */
const pins = () => {
  const text = document.querySelector("nav section")?.textContent ?? "";
  return PINNED.toSorted((one, other) => text.indexOf(one) - text.indexOf(other));
};

placeRows();

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["tides", "charts", "piers", "shoals", "buoys"]);
  await ask(loft["projects.pin"]({ projectIds: PINNED.map((name) => ProjectId.make(`project of ${name}`)) }));
  app.moveUnder("buoys", "shoals");
  app.server.tell("changes.watch", [["projects"]]);
  await app.until(
    "the pinned ones",
    () => document.querySelector("nav section")?.textContent.startsWith("Pinned") === true,
  );
  await app.until("one inside of the other", () => app.besides("Fold shoals") !== undefined);
  const later = window.setTimeout.bind(window);
  vi.stubGlobal("setTimeout", (run: () => void, after = 0) => later(run, waitOf(after)));
  app.server.isAway = true;
  app.server.lose();
});
afterAll(() => {
  vi.unstubAllGlobals();
});

/** What is told in a corner of the page is one too. */
const dialog = () =>
  [...document.querySelectorAll("[role=alertdialog], [role=dialog]")].find(
    (one) => one.closest("[role=region]") === null,
  );
const openMenu = (name: string) => {
  app.besides(`Settle ${name}`)?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
};

it("tells that pinned projects weren't put in another order, and has them as they were", async () => {
  await dragOnto(app, "piers", "charts");
  await app.until("the first move", () => pins().join() === "tides,piers,charts");
  // Before anything is said of that.
  await dragOnto(app, "piers", "tides");
  await app.until("the second move", () => pins().join() === "piers,tides,charts");
  await app.until("why not", () => document.body.textContent.includes(`Couldn't reorder the projects: ${AWAY}`));
  await app.until("the order as it was", () => pins().join() === PINNED.join());
  expect(app.server.asked("projects.pin")).toHaveLength(1);
});

it("tells in the dialog that a project with others inside wasn't deleted, which can be tried again", async () => {
  openMenu("shoals");
  await app.press("Delete…");
  await app.until("the question", app.asksSomething);
  await app.press("Delete");
  await app.until("why not", () => dialog()?.textContent.includes(AWAY) === true);
  const button = [...(dialog()?.querySelectorAll("button") ?? [])].find(({ textContent }) => textContent === "Delete");
  expect(button?.disabled).toBe(false);
});

import { openApp } from "./app.ts";
import { haveDrags } from "./dragEvents.ts";
import {
  dragOnto,
  HIGH,
  letGo,
  list,
  middleOf,
  moveTo,
  placeRows,
  rowOf,
  rows,
  shown,
  take,
  TOP,
  WIDE,
} from "./sidebarRows.ts";

import { loft } from "@loft/client/connection/rpc";
import { ProjectId } from "@loft/domain/Project";
import { stays } from "@loft/domain/testing/waiting";
import { ZoneId } from "@loft/domain/Zone";
import type { Zone } from "@loft/domain/Zone";
import { ask } from "@loft/plugin/host/ask";
import * as Effect from "effect/Effect";
import { flushSync } from "react-dom";
import { beforeAll, expect, it } from "vite-plus/test";

// Rows of the sidebar that are dragged. The message field is in the lower right corner.

const [WORK, HOME] = [ZoneId.make("work"), ZoneId.make("home")];
const ZONES: ReadonlyArray<Zone> = [
  { id: WORK, name: "Work", isUsual: true, settings: {} },
  { id: HOME, name: "Home", isUsual: false, settings: {} },
];

const FIELD = new DOMRect(400, 700, 800, 100);
const field = () => document.querySelector("[data-takes-tabs] [contenteditable=true]");
/** Where something can be let go of to pin it, while nothing else is pinned. */
const place = () =>
  [...document.querySelectorAll("[data-app-sidebar] p")].find((one) => one.textContent === "Drop to pin");

placeRows((element) => {
  if (element.closest("[data-takes-tabs]") !== null) {
    return FIELD;
  }
  return element.contains(place() ?? null) && !element.contains(list()) ? new DOMRect(0, TOP, WIDE, HIGH) : undefined;
});
Object.assign(document, {
  // Below the last line, the pointer is after the paragraph, not in it.
  caretPositionFromPoint: () => ({ offsetNode: field(), offset: 1 }),
  elementsFromPoint: (x: number, y: number) =>
    x >= FIELD.left && y >= FIELD.top ? [field()].filter((one) => one !== null) : [],
});

haveDrags();

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["garden", "charts", "tides", "buoys"], (server) => {
    server.answer("zones.list", () => ZONES);
  });
  app.enter("garden", HOME);
  app.enter("charts", WORK);
  app.enter("tides", WORK);
  app.enter("buoys", WORK);
  await app.open("charts");
  await app.until("the sidebar", () => rows().length === 5);
});

/** Waits until the list is so, and sees that it stays so: it must not go back and forth under a pointer that rests. */
const listIs = async (wanted: ReadonlyArray<string>) => {
  const isSo = () => shown().join("\n") === wanted.join("\n");
  await app.until(`${wanted.slice(0, 3).join(", ")} … in the list`, isSo);
  expect(await Effect.runPromise(Effect.sync(shown).pipe(stays(isSo)))).toEqual(wanted);
};
const pinnedNow = () => app.server.asked("projects.pin").map(({ projectIds }) => projectIds);

it("moves nothing as a drag begins, and only the row once it is where it can be pinned", async () => {
  const atRest = shown();
  expect(atRest[0]).toBe("Open");
  expect(place()).toBeUndefined();
  await take(app, "charts");
  expect(place()).toBeDefined();
  await listIs(atRest);
  const asPinned = ["Pinned", "charts", "Open", ...atRest.slice(1).filter((name) => name !== "charts")];
  // In and out again, by the same border, whatever the list is like then.
  const border = TOP + HIGH;
  for (const [y, wanted] of [
    [border + 1, atRest],
    [border - 1, asPinned],
    [TOP + 1, asPinned],
    [border - 1, asPinned],
    [border + 1, atRest],
    [border - 1, asPinned],
  ] as const) {
    moveTo(60, y);
    await listIs(wanted);
  }
  letGo(60, border - 1);
  await app.until("the server to be told", () => pinnedNow().length === 1);
  expect(pinnedNow()).toEqual([["project of charts"]]);
  await listIs(asPinned);
  expect(place()).toBeUndefined();
});

it("unpins the last one at the border where it is pinned", async () => {
  const pinned = shown();
  expect(pinned.slice(0, 3)).toEqual(["Pinned", "charts", "Open"]);
  const border = TOP + 2 * HIGH;
  await take(app, "charts");
  await listIs(pinned);
  for (const [y, first] of [
    [border + 1, "Open"],
    [TOP + HIGH - 1, "Pinned"],
    [border + 1, "Open"],
  ] as const) {
    moveTo(60, y);
    await app.until(`${first} at the top`, () => shown()[0] === first);
    await listIs(shown());
    expect(shown()).toContain("charts");
  }
  letGo(60, border + 1);
  await app.until("the server to be told", () => pinnedNow().length === 2);
  expect(pinnedNow()[1]).toEqual([]);
  expect(shown()[0]).toBe("Open");
});

it("leaves the first row alone until it is taken away from where it is", async () => {
  const atRest = shown();
  const [, first = ""] = atRest;
  // Where it is counts as pinned for all others.
  await take(app, first);
  moveTo(60, TOP + HIGH + 1);
  await listIs(atRest);
  moveTo(60, TOP + HIGH - 1);
  await app.until("it to be pinned", () => shown()[0] === "Pinned" && shown()[1] === first);
  flushSync(() => {
    document.dispatchEvent(new KeyboardEvent("keydown", { code: "Escape", bubbles: true }));
  });
  await listIs(atRest);
  expect(place()).toBeUndefined();
});

it("hands a row to a message, and moves nothing in the sidebar by that", async () => {
  const atRest = shown();
  const told = pinnedNow().length;
  app.leaveField();
  await take(app, "tides");
  moveTo(FIELD.left + 50, FIELD.top + 50);
  await listIs(atRest);
  letGo(FIELD.left + 50, FIELD.top + 50);
  app.typeAtCaret("here");
  expect(field()?.children).toHaveLength(1);
  await app.until("it in the message", () => app.written().includes("tides here"));
  await listIs(atRest);
  expect(pinnedNow()).toHaveLength(told);
  app.send();
  await app.until("the message", () => app.server.asked("threads.send").length === 1);
  expect(app.server.asked("threads.send")[0]?.message.text.trim()).toBe("[@tides](loft:thread/tides) here");
});

it("does not put what is in another zone into it", async () => {
  await take(app, "garden");
  moveTo(FIELD.left + 50, FIELD.top + 50);
  await listIs(shown());
  letGo(FIELD.left + 50, FIELD.top + 50);
  await listIs(shown());
  expect(app.written()).not.toContain("garden");
});

it("puts a pinned one past those that are seen, and so past one between them that is settled", async () => {
  app.moveUnder("buoys", "tides");
  const pins = ["tides", "garden", "charts"].map((name) => ProjectId.make(`project of ${name}`));
  await ask(loft["projects.pin"]({ projectIds: pins }));
  app.server.tell("changes.watch", [["projects"]]);
  await app.until("the pinned ones", () => shown()[0] === "Pinned" && shown().at(-1) === "Open");
  app.besides("Settle garden")?.click();
  await app.until("one among the settled", () => rowOf("garden") === undefined);
  const told = pinnedNow().length;
  await dragOnto(app, "charts", "tides");
  await app.until("the server to be told", () => pinnedNow().length === told + 1);
  expect(pinnedNow().at(-1)).toEqual([pins[2], pins[0], pins[1]]);
  expect(shown().slice(0, 3)).toEqual(["Pinned", "charts", "tides"]);
});

const flying = () => document.querySelector(".cursor-grabbing")?.querySelectorAll("[data-slides]").length;
const escape = () => {
  flushSync(() => {
    document.dispatchEvent(new KeyboardEvent("keydown", { code: "Escape", bubbles: true }));
  });
};
const movedBy = () => rowOf("charts")?.closest<HTMLElement>("[style*=translate3d]")?.style.transform;
it("is dragged by its row alone, and is open again wherever that ends", async () => {
  const pins = ["tides", "charts"].map((name) => ProjectId.make(`project of ${name}`));
  await ask(loft["projects.pin"]({ projectIds: pins }));
  app.server.tell("changes.watch", [["projects"]]);
  await app.until("both pinned", () => shown().slice(0, 4).join() === "Pinned,tides,buoys,charts");
  const atRest = shown();
  const alone = atRest.filter((name) => name !== "buoys");

  await take(app, "tides");
  expect(flying()).toBe(1);
  await listIs(alone);
  // Over the edge of the other one, which gives way by no more than a row.
  moveTo(60, middleOf(rowOf("charts")) + HIGH / 2 - 2);
  await app.until("the other to give way", () => movedBy() !== undefined);
  expect(movedBy()).toBe(`translate3d(0, ${-HIGH}px, 0)`);
  escape();
  await listIs(atRest);

  await dragOnto(app, "tides", "charts");
  await listIs(["Pinned", "charts", "tides", "buoys", ...atRest.slice(4)]);
});

it("folds the children in sight while the other pinned row already gives way by one row", async () => {
  const pins = ["tides", "charts"].map((name) => ProjectId.make(`project of ${name}`));
  await ask(loft["projects.pin"]({ projectIds: pins }));
  app.server.tell("changes.watch", [["projects"]]);
  await app.until("both pinned", () => shown().slice(0, 4).join() === "Pinned,tides,buoys,charts");
  const child = rowOf("buoys");
  const edge = middleOf(rowOf("charts")) - HIGH / 2 - 2;
  // Leave the fold at its full height, as in its first frame.
  document.documentElement.removeAttribute("data-calm");
  Object.assign(Element.prototype, {
    animate: () => ({ finished: Promise.resolve(), cancel: () => undefined }),
  });
  await take(app, "tides");
  expect(child?.closest("[data-fold=folding][data-folding]")).toBeTruthy();
  expect(child?.closest('[hidden], [style*="opacity: 0"]')).toBeNull();
  moveTo(60, edge);
  await app.until("the other to give way", () => movedBy() !== undefined);
  expect(movedBy()).toBe(`translate3d(0, ${-HIGH}px, 0)`);
  document.documentElement.setAttribute("data-calm", "");
  escape();
});

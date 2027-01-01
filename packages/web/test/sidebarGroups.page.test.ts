import { allHere, openApp } from "./app.ts";
import { HIGH, letGo, lit, middleOf, moveTo, placeRows, rowOf, rows, shown, take, TOP, WIDE } from "./sidebarRows.ts";

import { loft } from "@loft/client/connection/rpc";
import { ProjectId } from "@loft/domain/Project";
import type { MovePreview } from "@loft/domain/ProjectMove";
import { stays } from "@loft/domain/testing/waiting";
import { ZoneId } from "@loft/domain/Zone";
import type { Zone } from "@loft/domain/Zone";
import { ask } from "@loft/plugin/host/ask";
import * as Effect from "effect/Effect";
import { beforeAll, expect, it } from "vite-plus/test";

// Projects that are dragged onto others in the sidebar change which threads their agents can see.

const [PERSONAL, HOME] = [ZoneId.make("personal"), ZoneId.make("home")];
const ZONES: ReadonlyArray<Zone> = [
  { id: PERSONAL, name: "Personal", isUsual: true, settings: {} },
  { id: HOME, name: "Home", isUsual: false, settings: {} },
];
const idOf = (name: string) => ProjectId.make(`project of ${name}`);

placeRows((element) => (element.textContent === "Drop to pin" ? new DOMRect(0, TOP, WIDE, HIGH) : undefined));

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["garden", "charts", "tides", "piers", "buoys"], (server) => {
    server.answer("zones.list", () => ZONES);
    server.answer("handover.ways", () => []);
  });
  app.enter("garden", HOME);
  app.moveUnder("buoys", "piers");
  await app.open("charts");
  await app.until("the sidebar", () => rows().length === 6);
});

const moves = () => app.server.asked("projects.move");
/** A toast has that role too. */
const dialog = () => allHere("[role=dialog]").find((one) => one.closest("[role=region]") === null);
/**
 * Lets go there. After a drag its library stops every click until a timer of 50 ms has run, which is late where the page
 * has much to do. One that begins after it runs after it.
 */
const drop = (y: number) => {
  letGo(60, y);
  return new Promise((resolve) => {
    window.setTimeout(resolve, 50);
  });
};
/** Whether the open list would take what is dragged out of what it is inside of. */
const takesOut = () => document.querySelector("[data-takes-out=now]") !== null;
/** Takes one to the middle of the row of another, and waits until that says that it takes it. */
const holdOver = async (name: string, target: string) => {
  await take(app, name);
  const y = middleOf(rowOf(target));
  moveTo(60, y);
  await app.until(`${target} to be lit`, () => lit() === target);
  return () => drop(y);
};
const isUnder = (name: string, parent: string) => shown().indexOf(name) === shown().indexOf(parent) + 1;
/** Takes back what a note says. One from before may still be on the page, on its way out. */
const undo = async (says: string) => {
  const button = () =>
    [...document.querySelectorAll("button")].find(({ parentElement }) => parentElement?.textContent === `${says}Undo`);
  await app.until(says, () => button() !== undefined);
  button()?.click();
};

it("asks before two top-level rows can see each other's threads", async () => {
  const atRest = shown();
  const letIn = await holdOver("charts", "tides");
  expect(shown()).toEqual(atRest);
  await letIn();
  await app.until("the move preview", () => dialog() !== undefined || moves().length !== 0);
  expect(moves()).toHaveLength(0);
  await app.until("the new parent", () => dialog()?.textContent.includes("Gain: tides") === true);
  expect(dialog()?.textContent).not.toContain("Nothing changes");
  await app.press("Move");
  await app.until("it under the other", () => isUnder("charts", "tides"));
  expect(moves()[0]).toMatchObject({ projectId: idOf("charts"), parentId: idOf("tides") });
  expect(lit()).toBeUndefined();
  await undo("Moved “charts”");
  await app.until("the list as it was", () => shown().join() === atRest.join());
  expect(moves()[1]).toMatchObject({ projectId: idOf("charts"), parentId: null });
});

it("asks first where something changes, with the target chosen", async () => {
  const told = moves().length;
  const says: MovePreview = {
    problem: null,
    zone: { from: PERSONAL, to: PERSONAL },
    comes: [
      {
        setting: "instructions",
        name: "",
        value: "Mind the tide.",
        source: { kind: "project", id: idOf("tides"), name: "tides" },
      },
    ],
    goes: [],
    credentials: { comes: [], goes: [] },
    kept: { comes: [], goes: [], stays: [] },
  };
  app.server.answer("projects.previewMove", () => says);
  await (
    await holdOver("charts", "tides")
  )();
  await app.until("what would change", () => dialog()?.textContent.includes("Mind the tide.") === true);
  expect(moves()).toHaveLength(told);
  expect(dialog()?.querySelector("[role=option][aria-selected=true]")?.textContent).toBe("tides");
  await app.press("Move");
  await app.until("it to be moved", () => moves().length === told + 1);
  expect(moves().at(-1)).toMatchObject({ projectId: idOf("charts"), parentId: idOf("tides") });
  await app.until("no dialog", () => dialog() === undefined);
});

it("asks before threads can use their own permission levels again", async () => {
  const told = moves().length;
  const level = { setting: "level", name: "", value: "read" } as const;
  const preview: MovePreview = {
    problem: null,
    zone: { from: PERSONAL, to: PERSONAL },
    comes: [{ ...level, source: { kind: "project", id: idOf("buoys"), name: "buoys" } }],
    goes: [{ ...level, source: { kind: "preset", id: "safety", name: "Safety", enforced: true } }],
    credentials: { comes: [], goes: [] },
    kept: { comes: [], goes: [], stays: [] },
  };
  app.server.answer("projects.previewMove", () => preview);

  await (
    await holdOver("buoys", "tides")
  )();
  await app.until("the permission levels", () => dialog()?.textContent.includes("Permission level") === true);
  expect(moves()).toHaveLength(told);
  expect(dialog()?.textContent).toContain("Gain: charts, tides");
  expect(dialog()?.textContent).toContain("Lose: piers");
  expect(dialog()?.textContent).toContain("Read only (enforced)");
  expect(dialog()?.textContent).toContain("Threads can use their own permission levels again.");
  await app.press("Cancel");
  await app.until("no dialog", () => dialog() === undefined);
});

it("never goes to another zone without that dialog", async () => {
  const told = moves().length;
  app.server.answer("projects.previewMove", () => ({
    problem: null,
    zone: { from: PERSONAL, to: HOME },
    comes: [],
    goes: [],
    credentials: { comes: [], goes: [] },
    kept: { comes: [], goes: [], stays: [] },
  }));
  await (
    await holdOver("tides", "garden")
  )();
  await app.until("the zones", () => dialog()?.textContent.includes("from the zone Personal to Home") === true);
  expect(moves()).toHaveLength(told);
  await app.press("Cancel");
  await app.until("no dialog", () => dialog() === undefined);
});

it("does not go into what is inside of it, nor where it is already", async () => {
  await take(app, "piers");
  // What is inside is out of the way.
  expect(rowOf("buoys")).toBeUndefined();
  await drop(middleOf(rowOf("piers")));
  await app.until("it to be back", () => rowOf("buoys") !== undefined);
  // Nor into the one that it is in already.
  const told = app.server.asked("projects.previewMove").length;
  await take(app, "buoys");
  const aim = rowOf("piers");
  expect(aim).toBeDefined();
  const y = middleOf(aim);
  moveTo(60, y);
  expect(await Effect.runPromise(Effect.sync(lit).pipe(stays((one) => one === undefined)))).toBeUndefined();
  await drop(y);
  expect(app.server.asked("projects.previewMove")).toHaveLength(told);
});

it("unfolds what it is held over for a while", async () => {
  app.besides("Fold piers")?.click();
  await app.until("it folded", () => rowOf("buoys") === undefined);
  const told = app.server.asked("projects.previewMove").length;
  await holdOver("garden", "piers");
  await app.until("what is inside", () => rowOf("buoys") !== undefined);
  moveTo(60, TOP + 1000);
  await app.until("nothing to be lit", () => lit() === undefined);
  await drop(TOP + 1000);
  expect(app.server.asked("projects.previewMove")).toHaveLength(told);
});

it("is taken out by a drop beside what it is inside of", async () => {
  app.server.answer("projects.previewMove", () => ({
    problem: null,
    zone: { from: PERSONAL, to: PERSONAL },
    comes: [],
    goes: [],
    credentials: { comes: [], goes: [] },
    kept: { comes: [], goes: [], stays: [] },
  }));
  const told = moves().length;
  await take(app, "buoys");
  // At the edge of its own parent it stays.
  const own = middleOf(rowOf("piers"));
  moveTo(60, own - HIGH / 2 + 2);
  expect(takesOut()).toBe(false);
  const y = middleOf(rowOf("garden")) - HIGH / 2 + 2;
  moveTo(60, y);
  await app.until("the list to be lit", takesOut);
  expect(lit()).toBeUndefined();
  await drop(y);
  await app.until("the old parent", () => dialog()?.textContent.includes("Lose: piers") === true);
  expect(dialog()?.textContent).not.toContain("Gain:");
  await app.press("Move");
  await app.until("it to be moved", () => moves().length === told + 1);
  expect(moves().at(-1)).toMatchObject({ projectId: idOf("buoys"), parentId: null });
  await app.until("no dialog", () => dialog() === undefined);
});

it("unpins only on confirmation and undoes both changes", async () => {
  const pins = [idOf("piers"), idOf("buoys")];
  const pinnedNow = () => app.server.asked("projects.pin").at(-1)?.projectIds;
  await ask(loft["projects.pin"]({ projectIds: pins }));
  app.server.tell("changes.watch", [["projects"]]);
  await app.until("the pinned ones", () => shown().slice(0, 3).join() === "Pinned,piers,buoys");
  const told = moves().length;
  const letIn = await holdOver("piers", "buoys");
  // The other one has not given way.
  expect(rowOf("buoys")?.closest("[style*=translate3d]") ?? null).toBeNull();
  await letIn();
  await app.until("the pinned target", () => dialog()?.textContent.includes("Gain: buoys") === true);
  expect(pinnedNow()).toEqual(pins);
  await app.press("Move");
  await app.until("it to be moved and unpinned", () => pinnedNow()?.join() === pins[1]);
  expect(moves().slice(told)).toMatchObject([{ projectId: pins[0], parentId: pins[1] }]);
  await app.until("it under the other", () => shown().slice(0, 3).join() === "Pinned,buoys,piers");
  await undo("Moved “piers”");
  await app.until("both back", () => shown().slice(0, 3).join() === "Pinned,piers,buoys");
  expect(pinnedNow()).toEqual(pins);
});

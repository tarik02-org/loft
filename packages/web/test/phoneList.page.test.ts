import { PHONE, sizePage } from "./page.ts";
import { agent, allHere, openApp, user } from "./app.ts";
import { finishDrawing } from "./draw.ts";

import { CallId } from "@loft/domain/CallId";
import { Rejected } from "@loft/domain/error";
import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import { flushSync } from "react-dom";
import { beforeAll, beforeEach, expect, it } from "vite-plus/test";

// What a finger does to the rows of the list: draws them aside, stays on them, and chooses several.

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  sizePage(PHONE);
  app = await openApp(["tides", "charts", "harbors", "lights", "piers", "buoys", "ferries"], (server) => {
    const projectId = ProjectId.make("project of ferries");
    const planned = (because: string) => ({ _tag: "NotYet" as const, projectId, because, isPlanned: true });
    server.answer("projects.outcomes", () => [planned("Nightly is planned"), planned("Weekly is planned")]);
  });
});

const title = () => document.querySelector("h1")?.textContent;
const row = (name: string) =>
  [...document.querySelectorAll<HTMLElement>("section a")].find(
    ({ textContent }) => textContent.startsWith(name) || textContent.startsWith(`Unread${name}`),
  );
const isOpen = (name: string) => row(name) !== undefined;
const sheet = () =>
  allHere("[role=dialog], [role=alertdialog]").findLast((one) => one.closest("[role=region]") === null) ?? null;
/** One app is there for all tests, and each has rows of its own. What one that failed has left open is closed. */
beforeEach(async () => {
  if (sheet() !== null) {
    app.key("Escape");
    await app.until("no sheet", () => sheet() === null);
  }
  if (title()?.endsWith("selected") === true) {
    await app.touch("Cancel");
  }
  await app.until("the threads", () => title() === "Threads");
});

const updates = () => app.server.asked("projects.update");
/** Takes back what a toast tells of. */
const undo = async (says: string) => {
  const button = () =>
    [...document.querySelectorAll("button")].find(
      ({ textContent, parentElement }) => textContent === "Undo" && parentElement?.textContent.startsWith(says),
    );
  await app.until(`“${says}” with “Undo”`, () => button() !== undefined);
  button()?.click();
};

/** Draws a row aside, by so many pixels. */
const draw = (name: string, by: number) => {
  const point = (type: string, x: number, buttons: number) => {
    flushSync(() => {
      row(name)?.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          pointerId: 1,
          pointerType: "touch",
          buttons,
          clientX: x,
          clientY: 300,
        }),
      );
    });
  };
  // On a busy machine the row may be there before its effects have run. The gesture would then end with them.
  finishDrawing();
  point("pointerdown", 200, 1);
  for (const part of [0.25, 0.5, 0.75, 1]) {
    point("pointermove", 200 + by * part, 1);
  }
  point("pointerup", 200 + by, 0);
};
/** Lifts the finger from a row, and answers whether that presses nothing. */
const lift = (name: string) => {
  const end = new Event("touchend", { bubbles: true, cancelable: true });
  row(name)?.dispatchEvent(end);
  return end.defaultPrevented;
};
const hold = (name: string) => {
  flushSync(() => {
    row(name)?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 }));
  });
};

it("settles a project whose row is drawn past the middle, and takes that back", async () => {
  const before = updates().length;
  draw("tides", 260);
  await app.until("no tides", () => !isOpen("tides"));
  expect(updates().slice(before)).toEqual([{ projectId: "project of tides", settled: true }]);
  await undo("Settled: tides");
  await app.until("tides again", () => isOpen("tides"));
  expect(updates().at(-1)).toEqual({ projectId: "project of tides", settled: false });
  // It was drawn, and not pressed.
  expect(window.location.pathname).toBe("/threads");
});

it("says what is paused with a project that somebody settles", async () => {
  draw("ferries", 260);
  await undo("Settled: ferries · 2 automations paused");
  await app.until("ferries again", () => isOpen("ferries"));
  expect(updates().at(-1)).toEqual({ projectId: "project of ferries", settled: false });
});

it("shows what can be done to a row that is drawn less far, and asks until when it is snoozed", async () => {
  const before = updates().length;
  draw("charts", -120);
  await app.button("More");
  expect(updates()).toHaveLength(before);
  await app.press("Snooze");
  await app.until("the times", () => sheet()?.textContent.includes("Tomorrow") === true);
  await app.touch("Tomorrow");
  await app.until("no charts", () => !isOpen("charts"));
  expect(updates().at(-1)?.projectId).toBe("project of charts");
  expect(updates().at(-1)?.snoozedUntil).toBeGreaterThan(0);
  await undo("Snoozed: charts");
  await app.until("charts again", () => isOpen("charts"));
  expect(updates().at(-1)).toEqual({ projectId: "project of charts", snoozedUntil: null });
});

it("has the menu of a row that is held in a sheet, with each thing once", async () => {
  expect(lift("lights")).toBe(false);
  hold("lights");
  // The browser would press what came under the finger.
  expect(lift("lights")).toBe(true);
  await app.until("the menu", () => sheet()?.textContent.includes("Move into a project…") === true);
  await app.touch("Pin");
  await app.until("a pinned one", () => document.querySelector("section")?.textContent.startsWith("Pinned") === true);
  expect(updates().at(-1)).toEqual({ projectId: "project of lights", pinned: true });
});

const entry = () => sheet()?.querySelector("[role=checkbox]");
it("has a check in the sheet of a row that is not to settle by itself, and takes it off again", async () => {
  for (const [isOn, settlesOnlyByHand] of [
    ["false", true],
    ["true", false],
  ] as const) {
    // A sheet has what is known as the row is held, so it is held again until the answer is there.
    await app.until(`the entry with ${isOn}`, () => {
      hold("piers");
      return entry()?.textContent === "Do not settle" && entry()?.getAttribute("aria-checked") === isOn;
    });
    await app.touch("Do not settle");
    await app.until("no sheet", () => sheet() === null);
    expect(updates().at(-1)).toEqual({ projectId: "project of piers", settlesOnlyByHand });
  }
});

it("settles several at once, and takes that back for all of them", async () => {
  await app.touch("Select");
  await app.touch("harbors");
  await app.touch("piers");
  await app.until("two", () => title() === "2 selected");
  await app.touch("Settle");
  await app.until("the threads", () => title() === "Threads");
  await app.until("neither of them", () => !isOpen("harbors") && !isOpen("piers"));
  expect(isOpen("buoys")).toBe(true);
  await undo("Settled: 2 projects");
  await app.until("both again", () => isOpen("harbors") && isOpen("piers"));
});

const isDisabled = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("[role=toolbar] button")].find(
    ({ textContent }) => textContent === name,
  )?.disabled;

it("has one row for a project with several threads, which leads into it, and is settled as one", async () => {
  hold("buoys");
  await app.until("the menu", () => sheet()?.textContent.includes("Move into a project…") === true);
  await app.touch("Fork");
  await app.comesTo("Fork of buoys");
  await app.touch("Back");
  await app.until("the threads", () => title() === "Threads");
  await app.until("both of them in one", () => row("buoys")?.textContent.includes("2 threads") === true);
  expect(isOpen("Fork of buoys")).toBe(false);
  draw("buoys", 260);
  await undo("Settled: buoys");
  await app.until("it again", () => isOpen("buoys"));
  await app.touch("buoys");
  await app.comesTo("Fork of buoys");
  // Its own commands go by the address.
  await app.until("its address", () => window.location.pathname === "/threads/fork-of-buoys");
  // The others are below what there is to know of this one.
  await app.touch("Fork of buoys");
  await app.until("all threads", () => sheet()?.querySelector("nav[aria-label='Threads of buoys']") !== null);
  expect(sheet()?.querySelector("nav [aria-current=page]")?.textContent).toContain("Fork of buoys");
  // One that is begun there leads to them too.
  await app.touch("New thread");
  await app.until("no sheet", () => sheet() === null);
  await app.touch("All threads of buoys");
  await app.until("all threads", () => sheet()?.querySelector("nav[aria-label='Threads of buoys']") !== null);
  await app.touch("Fork of buoys");
  await app.comesTo("Fork of buoys");
  await app.touch("Back");
});

it("keeps one that has failed where a finger settles it", async () => {
  app.say("lights", "failed", [user("Go on.")]);
  app.know("lights", { unread: true });
  await app.until("that it failed", () => row("lights")?.textContent.includes("The last turn failed") === true);
  const before = updates().length;
  draw("lights", 260);
  await undo("Settled: lights");
  await app.until("it again", () => isOpen("lights"));
  expect(updates().slice(before)[0]).toEqual({ projectId: "project of lights", settled: true });
  app.know("lights", { unread: false, state: "idle" });
});

it("shows a destructive spinner and status on a failed row whose subagent still runs", async () => {
  app.know("lights", { state: "failed", unread: false });
  app.know("lights-helper", {
    projectId: ProjectId.make("project of lights"),
    parent: { threadId: ThreadId.make("lights"), callId: CallId.make("c") },
    state: "running",
  });
  await app.until(
    "red spinner and failure status on phone row",
    () =>
      Boolean(row("lights")?.querySelector(".text-destructive")) &&
      row("lights")?.querySelector(".text-destructive-foreground")?.textContent ===
        "The last turn failed, subagent still working",
  );
  expect(row("lights")?.querySelector(".text-destructive")).not.toBeNull();
  app.know("lights-helper", { state: "idle" });
  app.know("lights", { unread: false, state: "idle" });
});

it("asks before deleting several projects at once, and restores all of them with one press", async () => {
  const removed = () => app.server.asked("projects.remove").map(({ projectId }) => projectId);
  await app.touch("Select");
  await app.touch("harbors");
  await app.touch("piers");
  await app.touch("Delete");
  await app.until("the question", app.asksSomething);
  expect(sheet()?.textContent).toContain("Delete 2 projects?");
  expect(sheet()?.textContent).toContain("You can restore them from Recently deleted for 30 days.");
  expect(sheet()?.querySelector("[role=radiogroup]")).toBeNull();
  expect(removed()).toEqual([]);
  await app.touch("Cancel");
  await app.until("no sheet", () => !app.asksSomething());
  expect(title()).toBe("2 selected");
  expect(removed()).toEqual([]);
  await app.touch("Delete");
  await app.until("the question", app.asksSomething);
  await app.touch("Delete");
  await app.until("the threads without them", () => title() === "Threads" && !isOpen("harbors") && !isOpen("piers"));
  expect(removed()).toEqual(["project of harbors", "project of piers"]);
  await undo("Deleted: 2 projects");
  await app.until("both again", () => isOpen("harbors") && isOpen("piers"));
});

it("has the way back for those that were deleted where one of several was refused", async () => {
  const refusal = new Rejected({ reason: "InUse", detail: "Its agents are still at work" });
  app.server.refuse("projects.remove", refusal, ({ projectId }) => projectId === "project of lights");
  const before = app.server.asked("projects.restore").length;
  await app.touch("Select");
  await app.touch("harbors");
  await app.touch("lights");
  await app.touch("Delete");
  await app.until("the question", app.asksSomething);
  await app.touch("Delete");
  await app.until("what was refused", () => sheet()?.textContent.includes("Its agents are still at work") === true);
  await app.touch("Cancel");
  await app.until("no sheet", () => !app.asksSomething());
  await app.touch("Cancel");
  await app.until("the threads without the other", () => title() === "Threads" && !isOpen("harbors"));
  expect(isOpen("lights")).toBe(true);
  await undo("Deleted: harbors");
  await app.until("it again", () => isOpen("harbors"));
  expect(
    app.server
      .asked("projects.restore")
      .slice(before)
      .map(({ projectId }) => projectId),
  ).toEqual(["project of harbors"]);
});

it("tells of each of two that are settled one right after the other", async () => {
  await app.until("both", () => isOpen("piers") && isOpen("lights"));
  const before = updates().length;
  draw("piers", 260);
  draw("lights", 260);
  await undo("Settled: piers");
  await undo("Settled: lights");
  await app.until("both again", () => isOpen("piers") && isOpen("lights"));
  expect(
    updates()
      .slice(before)
      .flatMap(({ projectId, settled }) => (settled === true ? [projectId] : [])),
  ).toEqual(["project of piers", "project of lights"]);
});

it("chooses a row with all below it, and lets go of it with one of those", async () => {
  app.moveUnder("tides", "charts");
  await app.until("one inside of the other", () => document.querySelector("[aria-label='Fold charts']") !== null);
  await app.touch("Select");
  await app.touch("charts");
  await app.until("both", () => title() === "2 selected");
  await app.touch("tides");
  await app.until("neither", () => title() === "0 selected");
  expect(isDisabled("Settle")).toBe(true);
});

it("shows all again once what it was narrowed to can be chosen no more", async () => {
  await app.touch("Projects");
  await app.until("the projects", () => sheet() !== null);
  await app.touch("charts");
  app.key("Escape");
  await app.until("those alone", () => sheet() === null && !isOpen("lights"));
  // It is no group any more, and another one is.
  app.moveUnder("tides", "piers");
  await app.until("all of them", () => isOpen("lights"));
  expect(isOpen("charts")).toBe(true);
});

it("has the card of a thread above the menu of a row that is held", async () => {
  app.say("tides", "idle", [user("When?"), agent("High water is at six.")]);
  await app.until("tides", () => isOpen("tides"));
  hold("tides");
  await app.until("what was said last", () => sheet()?.textContent.includes("High water is at six.") === true);
  expect(sheet()?.textContent).toContain("Snooze");
});

it("draws the fold button aside with the row, clear of Settle", async () => {
  draw("piers", 90);
  await app.button("Settle");
  const moved = row("piers")?.closest<HTMLElement>("[style*=translate]");
  expect(moved?.style.translate).toBe("76px");
  expect(moved?.querySelector("[aria-label='Fold piers']")).toBeTruthy();
});

it("reaches settled threads even with no tabs open", async () => {
  app.fork("ferries");
  app.close("ferries");
  app.close("fork-of-ferries");
  await app.until("the project", () => row("ferries")?.getAttribute("href")?.startsWith("/projects/") === true);
  const before = app.server.asked("threads.update").length;
  await app.touch("ferries");
  await app.touch("All threads of ferries");
  await app.until("the list in a sheet", () => sheet()?.getAttribute("aria-label") === "All threads of ferries");
  await app.touch("2 settled");
  await app.touch("Fork of ferries");
  await app.comesTo("Fork of ferries");
  expect(
    app.server
      .asked("threads.update")
      .slice(before)
      .some(({ settled }) => settled === false),
  ).toBe(false);
});

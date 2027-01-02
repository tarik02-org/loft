import { openApp } from "./app.ts";
import { typeInto } from "./draw.ts";
import { placeElsewhere } from "./layout.ts";
import { actionsAtBottom } from "./listActions.ts";

import { EnvironmentId, EnvironmentName } from "@loft/domain/Environment";
import type { Machine } from "@loft/domain/Machine";
import { ProjectId } from "@loft/domain/Project";
import { ProviderId, TemplateId, TemplateName } from "@loft/domain/Template";
import type { Template } from "@loft/domain/Template";
import { ALL_ZONES } from "@loft/domain/Zones";
import { flushSync } from "react-dom";
import { beforeAll, beforeEach, expect, it } from "vite-plus/test";

// Choosing several sandboxes on their page, and what is said and asked before something is done to them.

const GB = 1024 ** 3;
const template: Template = {
  provider: ProviderId.make("microsandbox:1"),
  image: "node:26",
  cpus: 2,
  memoryMb: 2048,
  setup: "",
  folders: ["~/work"],
  retention: {},
  id: TemplateId.make("node"),
  name: TemplateName.make("node"),
  zones: ALL_ZONES,
};
const { id: _id, name: _name, zones: _zones, ...spec } = template;
const machineOf = (name: string, change: Partial<Machine> = {}): Machine => ({
  environmentId: EnvironmentId.make(`id-${name}`),
  spec,
  fromTemplate: spec,
  projectId: ProjectId.make("project of tides"),
  kept: false,
  state: "cold",
  wanted: "cold",
  keepsPrograms: true,
  isAway: false,
  problem: null,
  heldUntil: null,
  archive: null,
  next: null,
  unsaved: [],
  takes: GB,
  ...change,
});
const FIRST: ReadonlyArray<Machine> = [
  machineOf("node-1", { state: "hot", wanted: "hot" }),
  machineOf("node-2", { unsaved: [{ path: "~/work/app", hasChanges: false, unpushed: 1 }] }),
  machineOf("node-3", { takes: 37 * GB, toWake: 90 * GB }),
  machineOf("node-4"),
  machineOf("node-5", { state: "archived", wanted: "archived" }),
];
let all = FIRST;
const asked: Array<unknown> = [];

let app: Awaited<ReturnType<typeof openApp>>;
const tell = () => {
  app.server.tell("changes.watch", [["machines", "environments"]]);
};
beforeAll(async () => {
  app = await openApp(["tides"], (loft) => {
    loft.answer("computers.waiting", () => []);
    loft.answer("environments.vitals", () => [[]]);
    loft.answer("environments.list", () =>
      all.map(({ environmentId }) => ({
        id: environmentId,
        name: EnvironmentName.make(environmentId.slice(3)),
        target: { _tag: "Made", templateId: template.id },
        zones: ALL_ZONES,
      })),
    );
    loft.answer("machines.list", () => all);
    loft.answer("machines.templates", () => [template]);
    loft.answer("machines.providers", () => []);
    loft.answer("machines.changeMany", (change) => {
      asked.push(change);
      const { environmentIds, to } = change;
      all = all.map((one) =>
        environmentIds.includes(one.environmentId) && to !== "kept" && to !== "released"
          ? { ...one, queued: { to, refused: null } }
          : one,
      );
    });
    loft.answer("machines.stopMany", ({ environmentIds }) => {
      all = all.map(({ queued, ...one }) =>
        queued === undefined || environmentIds.includes(one.environmentId) ? one : { ...one, queued },
      );
    });
  });
  window.history.pushState(null, "", "/sandboxes");
  await app.until("the list", () => rowOf("node-1") !== null);
});
beforeEach(async () => {
  asked.length = 0;
  const clear = document.querySelector<HTMLElement>("[aria-label='Clear selection']");
  flushSync(() => {
    clear?.click();
  });
  all = FIRST;
  tell();
  await app.until("the first list", () => rowOf("node-3") !== null && !bar().includes("waiting"));
});

const rowOf = (name: string) => document.querySelector<HTMLElement>(`main [data-setting="id-${name}"]`);
const bodyOf = (name: string) => rowOf(name)?.querySelector<HTMLElement>("button:not([role])");
const boxOf = (name: string) => rowOf(name)?.querySelector<HTMLElement>("[role=checkbox]");
const press = (on: HTMLElement | null | undefined, keys: MouseEventInit = {}) => {
  flushSync(() => {
    on?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...keys }));
  });
};
const key = (name: string, keys: KeyboardEventInit = {}) => {
  flushSync(() => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...keys }),
    );
  });
};
const setWords = async (words: string) => {
  const field = document.querySelector<HTMLInputElement>('main input[aria-label="Search sandboxes"]');
  if (field !== null) {
    flushSync(() => {
      typeInto(field, words);
    });
  }
  await app.until("the search", () => field?.value === words);
};
const chosen = () =>
  [...document.querySelectorAll("main [role=checkbox][aria-checked=true]")].map((one) =>
    one.getAttribute("aria-label")?.replace("Select ", ""),
  );
const bar = () => document.querySelector("main [aria-label='Sandboxes']")?.lastElementChild?.textContent ?? "";
const dialog = () => document.querySelector("[role=dialog]")?.textContent ?? "";

it("keeps actions at the bottom of the page on a short list", () => {
  press(boxOf("node-1"));
  expect(actionsAtBottom()).toBe(true);
});

it("chooses with the pointer, a range with Shift, and all that is shown", () => {
  press(boxOf("node-2"));
  expect(chosen()).toEqual(["node-2"]);
  press(bodyOf("node-4"), { shiftKey: true });
  expect(chosen()).toEqual(["node-2", "node-3", "node-4"]);
  expect(bar()).toContain("3 selected · 39 GB");
  // While some are chosen, a press on a row does not open it.
  press(bodyOf("node-3"));
  expect(chosen()).toEqual(["node-2", "node-4"]);
  expect(dialog()).toBe("");
  press([...document.querySelectorAll<HTMLElement>("main button")].find((one) => one.textContent === "Select all 5"));
  expect(chosen()).toHaveLength(5);
  expect(bar()).toContain("Archive 4 of 5");
});

const tips = (name: string) =>
  [...(rowOf(name)?.querySelectorAll("[data-tip]") ?? [])].map((one) => one.getAttribute("data-tip"));
it("says how much room one needs to wake, where that is more than it takes", () => {
  expect(tips("node-3")).toContain("Needs 90 GB to wake");
  expect(tips("node-4").join()).not.toContain("to wake");
});

it("chooses by the keyboard", () => {
  bodyOf("node-2")?.focus();
  key(" ");
  expect(chosen()).toEqual(["node-2"]);
  key("Escape");
  expect(chosen()).toEqual([]);
  key("ArrowDown", { shiftKey: true });
  key("ArrowDown", { shiftKey: true });
  expect(chosen()).toEqual(["node-2", "node-3", "node-4"]);
  // Also from the circle, where the pointer leaves the focus.
  boxOf("node-4")?.focus();
  key("ArrowUp", { shiftKey: true });
  expect(chosen()).toEqual(["node-2", "node-3"]);
  key("a", { ctrlKey: true });
  expect(chosen()).toHaveLength(5);
});

const hold = (pointerType: string) =>
  new PointerEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, pointerType });
it("chooses by holding on a phone, where the right button of a mouse still brings the menu", async () => {
  // As `selecting.css` says of what is pressed.
  rowOf("node-2")?.style.setProperty("user-select", "none");
  flushSync(() => {
    bodyOf("node-2")?.dispatchEvent(hold("touch"));
  });
  expect(chosen()).toEqual(["node-2"]);
  expect(document.querySelector("[role=menu]")).toBeNull();
  flushSync(() => {
    bodyOf("node-3")?.dispatchEvent(hold("mouse"));
  });
  await app.until("the menu", () => document.querySelector("[role=menu]")?.textContent.includes("Copy name") === true);
  expect(chosen()).toEqual(["node-2"]);
  await app.press("Copy name");
  await app.until("no menu", () => document.querySelector("[role=menu]") === null);
});

it("lets go of what the list does not show any more", async () => {
  press(boxOf("node-1"));
  press(boxOf("node-3"));
  all = FIRST.filter(({ environmentId }) => environmentId !== "id-node-3");
  tell();
  await app.until("one less", () => rowOf("node-3") === null);
  expect(chosen()).toEqual(["node-1"]);
});

it("does nothing to one that is not shown any more as the question stands there", async () => {
  press(boxOf("node-3"));
  press(boxOf("node-4"));
  await app.press("Archive");
  await app.until("the question", () => dialog().includes("Archive 2 sandboxes?"));
  await setWords("node-4");
  await app.until("one less", () => dialog().includes("Archive 1 sandbox?"));
  expect(chosen()).toEqual(["node-4"]);
  await app.press("Cancel");
  await app.until("it closed", () => dialog() === "");
  await setWords("");
});

it("says what is lost before it archives them, and has the server do it", async () => {
  bodyOf("node-1")?.focus();
  key("a", { ctrlKey: true });
  await app.press("Archive 4 of 5");
  await app.until("the question", () => dialog().includes("Archive 4 sandboxes?"));
  expect(dialog()).toContain("Only ~/work is kept of each");
  expect(dialog()).toMatch(/isn't committed or pushed 1tides · node-2 · ~\/work\/app: 1 branch not pushed/);
  expect(dialog()).toMatch(/Awake now.*1tides · node-1/);
  expect(asked).toEqual([]);
  await app.press("Archive");
  await app.until("it closed", () => dialog() === "");
  const environmentIds = ["id-node-1", "id-node-2", "id-node-3", "id-node-4"];
  expect(asked).toEqual([{ environmentIds, to: "archived", newId: expect.any(String) }]);
  expect(chosen()).toEqual([]);
  await app.until("those that wait", () => bar().includes("4 waiting"));
  expect(rowOf("node-3")?.textContent).toContain("Waiting to be archived");
  all = [
    ...all.filter(({ environmentId }) => environmentId !== "id-node-3"),
    machineOf("node-3", { queued: { to: "archived", refused: "It was woken" } }),
  ];
  tell();
  await app.until("one that was refused", () => bar().includes("1 not changed"));
  expect(rowOf("node-3")?.textContent).toContain("Not archived: It was woken");
  await app.press("Stop");
  await app.until("none waits", () => !bar().includes("waiting"));
  expect(bar()).toContain("1 not changed");
});

const MANY = Array.from({ length: 30 }, (_, index) => machineOf(`node-${index + 10}`));
const drawn = () =>
  [...document.querySelectorAll("main [data-list-row]")].map((row) => row.getAttribute("data-setting")?.slice(3));
const loadMore = () =>
  [...document.querySelectorAll<HTMLElement>("main button")].find(({ textContent }) =>
    textContent.startsWith("Load more"),
  );
const showMany = async () => {
  all = MANY;
  tell();
  await app.until("many", () => drawn().includes("node-10") && !drawn().includes("node-1"));
};
const goTo = async (to: string, name: string) => {
  flushSync(() => {
    window.history.pushState(null, "", to);
  });
  await app.until(name, () => page()?.dataset["appPage"]?.startsWith(name) === true);
};
const page = () => document.querySelector<HTMLElement>("main [data-app-page]");

it("shows a few of each group with the count of all, and a link, a choice or a press brings more", async () => {
  await showMany();
  expect(drawn()).toEqual(["node-10", "node-11", "node-12", "node-13", "node-14"]);
  expect(document.querySelector("main h2")?.textContent).toBe("Asleep30");
  expect(loadMore()?.textContent).toBe("Load more (25 remaining)");
  await goTo("/sandboxes?row=id-node-30", "sandboxes");
  await app.until("the one that is meant", () => drawn().at(-1) === "node-30");
  expect(loadMore()?.textContent).toBe("Load more (24 remaining)");
  press(boxOf("node-12"));
  // Only what is seen is between two rows.
  press(bodyOf("node-30"), { shiftKey: true });
  expect(chosen()).toEqual(["node-12", "node-13", "node-14", "node-30"]);
  // And nothing is chosen unseen.
  await app.press("Select all 30");
  expect(chosen()).toHaveLength(30);
  // What is looked for next may have none of them.
  await setWords("nothing like it");
  await app.until("none", () => drawn().length === 0);
  await setWords("");
  await app.until("the first few again", () => drawn().length === 5);
  press(loadMore());
  expect(drawn()).toHaveLength(25);
  press(loadMore());
  expect(drawn()).toHaveLength(30);
  expect(loadMore()).toBeUndefined();
});

const scrollTo = async (top: number) => {
  const scroller = page();
  if (scroller !== null) {
    scroller.scrollTop = top;
  }
  // The browser tells of it with the next frame.
  await new Promise((done) => window.requestAnimationFrame(done));
};

it("is at the same row for who comes back another way than back, with what was brought", async () => {
  await showMany();
  while (loadMore() !== undefined) {
    press(loadMore());
  }
  await scrollTo(1510);
  await goTo("/projects", "projects");
  expect(page()?.scrollTop).toBe(0);
  all = [machineOf("node-01"), ...MANY];
  tell();
  // Once to hear of the new one, as nothing tells of sizes here.
  await goTo("/sandboxes", "sandboxes");
  await app.until("one more above", () => drawn().length === 31 && drawn()[0] === "node-01");
  await goTo("/projects", "projects");
  await goTo("/sandboxes", "sandboxes");
  await app.until("the same row, which is lower", () => page()?.scrollTop === 1610);
  expect(drawn()).toHaveLength(31);
  await scrollTo(0);
});

placeElsewhere((element) => (element.matches("[data-list-actions]") ? new DOMRect(0, 850, 800, 50) : undefined));
const pointer = (type: string, y: number, init: PointerEventInit = {}, on: EventTarget = window) => {
  flushSync(() => {
    on.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientY: y, buttons: 1, ...init }));
  });
};
const nextTurn = () =>
  new Promise((done) => {
    window.setTimeout(done);
  });
/** From the checkbox of a row, which are each 100 pixels high here. */
const pull = (name: string, init: PointerEventInit = {}) => {
  const y = (boxOf(name)?.getBoundingClientRect().top ?? 0) + 10;
  const box = boxOf(name);
  if (box !== null && box !== undefined) {
    pointer("pointerdown", y, init, box);
  }
  return (rows: number) => {
    pointer("pointermove", y + rows * 100, init);
  };
};

it("chooses all rows that a pull from a checkbox passes, and leaves them out from a chosen one", async () => {
  const down = pull("node-2");
  down(0);
  expect(chosen()).toEqual([]);
  down(2);
  expect(chosen()).toEqual(["node-2", "node-3", "node-4"]);
  down(1);
  expect(chosen()).toEqual(["node-2", "node-3"]);
  pointer("pointerup", 0);
  down(3);
  expect(chosen()).toEqual(["node-2", "node-3"]);

  const out = pull("node-3");
  out(-1);
  expect(chosen()).toEqual([]);
  key("Escape");
  expect(chosen()).toEqual(["node-2", "node-3"]);
  // The button is let go only later, and the browser tells of a press on where it went down.
  await nextTurn();
  pointer("pointerup", 0);
  press(boxOf("node-3"));
  expect(chosen()).toEqual(["node-2", "node-3"]);
  await nextTurn();

  // A button that was let go outside of the window tells nobody.
  const away = pull("node-4");
  away(1);
  pointer("pointermove", 0, { buttons: 0 });
  away(-3);
  expect(chosen()).toHaveLength(4);
  // The browser tells of a press too where the pointer is back at the checkbox.
  press(boxOf("node-4"));
  expect(chosen()).toHaveLength(4);
  await nextTurn();
});

it("leaves a finger to scroll until rows are being chosen", () => {
  const touch = { pointerType: "touch" };
  pull("node-2", touch)(2);
  expect(chosen()).toEqual([]);
  press(boxOf("node-1"));
  pull("node-2", touch)(1);
  expect(chosen()).toEqual(["node-1", "node-2", "node-3"]);
  pointer("pointercancel", 0, touch);
});

it("scrolls on for who pulls from the last row in sight, and not for who only presses there", async () => {
  await showMany();
  while (loadMore() !== undefined) {
    press(loadMore());
  }
  // It goes past the edge, so that the next one is nowhere to be reached.
  await scrollTo(50);
  const down = pull("node-19");
  down(0);
  await new Promise((done) => window.requestAnimationFrame(() => window.requestAnimationFrame(done)));
  expect(page()?.scrollTop).toBe(50);
  down(1);
  await app.until("rows below", () => chosen().includes("node-21"));
  expect(chosen().slice(0, 3)).toEqual(["node-19", "node-20", "node-21"]);
  pointer("pointerup", 0);
  await nextTurn();
  await scrollTo(0);
});

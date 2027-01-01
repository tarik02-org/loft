import { allHere, openApp } from "./app.ts";
import { typeInto } from "./draw.ts";
import { actionsAtBottom } from "./listActions.ts";

import { ProjectId } from "@loft/domain/Project";
import { projectOf } from "@loft/domain/testing/threads";
import { ZoneId } from "@loft/domain/Zone";
import type { Zone } from "@loft/domain/Zone";
import { flushSync } from "react-dom";
import { beforeAll, beforeEach, expect, it } from "vite-plus/test";

// The unified compact Projects page: toolbar search/filters, tree folding, row menus, and bulk actions.

const [PERSONAL, WORK] = [ZoneId.make("personal"), ZoneId.make("work")];
const ZONES: ReadonlyArray<Zone> = [
  { id: PERSONAL, name: "Personal", isUsual: true, settings: {} },
  { id: WORK, name: "Work", isUsual: false, settings: {} },
];

const NOW = Date.now();
const HARBOUR = ProjectId.make("project of harbour");
const DOCKS = ProjectId.make("project of docks");
const BILLING = ProjectId.make("project of billing");
const PIER = ProjectId.make("project of pier");
const BERTH = ProjectId.make("project of berth");
const ARCHIVE = ProjectId.make("project of archive");

let app: Awaited<ReturnType<typeof openApp>>;

beforeAll(async () => {
  app = await openApp(["harbour", "docks", "billing", "archive", "pier"], (server) => {
    server.answer("zones.list", () => ZONES);
    const projects = [
      projectOf(HARBOUR, { name: "Harbour", isNamed: true, zoneId: PERSONAL, touchedAt: NOW - 10_000 }),
      projectOf(DOCKS, {
        name: "Docks",
        isNamed: true,
        zoneId: PERSONAL,
        parentId: HARBOUR,
        touchedAt: NOW - 5_000,
      }),
      projectOf(ARCHIVE, { name: "Archive", isNamed: true, zoneId: PERSONAL, settled: true, touchedAt: NOW - 70_000 }),
      projectOf(PIER, {
        name: "Pier",
        isNamed: true,
        zoneId: PERSONAL,
        parentId: DOCKS,
        settled: true,
        touchedAt: NOW - 60_000,
      }),
      projectOf(BERTH, { name: "Berth", isNamed: true, zoneId: PERSONAL, parentId: PIER, settled: true }),
      projectOf(BILLING, { name: "Billing", isNamed: true, zoneId: WORK, touchedAt: NOW - 20_000 }),
      projectOf("project of invoices", {
        name: "Invoices",
        isNamed: true,
        zoneId: WORK,
        parentId: BILLING,
        touchedAt: NOW - 60_000,
      }),
    ];
    server.answer("projects.list", () => projects);
    server.answer("projects.some", ({ projectIds }) => projects.filter(({ id }) => projectIds.includes(id)));
  });
  window.history.pushState(null, "", "/projects");
  await app.until("projects list", () => rowOf(HARBOUR) !== null);
});

const main = () => document.querySelector("main");
const rowOf = (id: ProjectId) => main()?.querySelector<HTMLElement>(`[data-setting="${id}"]`) ?? null;
const bodyOf = (id: ProjectId) => rowOf(id)?.querySelector<HTMLElement>("button[data-row]") ?? null;
const boxOf = (id: ProjectId) => rowOf(id)?.querySelector<HTMLElement>("[role=checkbox]") ?? null;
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
const searchField = () => main()?.querySelector<HTMLInputElement>('input[aria-label="Search projects"]') ?? null;
const setWords = async (words: string) => {
  const field = searchField();
  if (field !== null) {
    flushSync(() => {
      typeInto(field, words);
    });
  }
  await app.until("the search", () => field?.value === words);
};
const chosen = () =>
  [...(main()?.querySelectorAll("[role=checkbox][aria-checked=true]") ?? [])].map((one) =>
    one.getAttribute("aria-label")?.replace("Select ", ""),
  );
const toolbar = () =>
  main()?.querySelector<HTMLElement>('[role="toolbar"][aria-label="Actions for selected projects"]');
const dialog = () =>
  allHere("[role=alertdialog], [role=dialog]").findLast((one) => one.closest("[role=region]") === null);
const trigger = () => main()?.querySelector<HTMLElement>('[role=combobox][aria-label^="Filter"]');
const chooseFilter = async (option: string) => {
  flushSync(() => {
    trigger()?.click();
  });
  const wanted = () =>
    [...document.querySelectorAll<HTMLElement>("[role=option]")].find((one) => one.textContent === option);
  await app.until(option, () => wanted() !== undefined);
  flushSync(() => {
    wanted()?.click();
  });
  flushSync(() => {
    trigger()?.click();
  });
  await app.until("filter closed", () => trigger()?.getAttribute("aria-expanded") !== "true");
};

beforeEach(async () => {
  const clear = main()?.querySelector<HTMLElement>("[aria-label='Clear selection']");
  if (clear !== null && clear !== undefined) {
    press(clear);
  }
  if (searchField()?.value) {
    await setWords("");
  }
  for (const chip of main()?.querySelectorAll<HTMLElement>('button[aria-label^="Remove filter "]') ?? []) {
    press(chip);
  }
  await app.until("all active rows shown", () => rowOf(HARBOUR) !== null && rowOf(BILLING) !== null);
});

it("keeps actions at the bottom of the page on a short list", () => {
  press(boxOf(HARBOUR));
  expect(actionsAtBottom()).toBe(true);
});

it("filters projects by search words and facets while preserving tree folding", async () => {
  expect(searchField()).not.toBeNull();
  // Nested subproject is shown and can be folded.
  expect(rowOf(DOCKS)).not.toBeNull();
  press(boxOf(HARBOUR));
  await app.press("Fold Harbour");
  await app.until("Docks hidden when folded", () => rowOf(DOCKS) === null);
  press(bodyOf(BILLING), { shiftKey: true });
  expect(chosen()).toEqual(["Harbour", "Billing"]);

  await app.press("Unfold Harbour");
  await app.until("Docks shown again", () => rowOf(DOCKS) !== null);

  expect(chosen()).toEqual(["Harbour", "Billing"]);
  press(bodyOf(BILLING), { shiftKey: true });
  expect(chosen()).toEqual(["Harbour", "Docks", "Billing"]);

  // Filter by words finds settled projects too.
  await setWords("Archive");
  await app.until("Archive found by search", () => rowOf(ARCHIVE) !== null && rowOf(HARBOUR) === null);
  await setWords("");
  await app.until("Harbour back", () => rowOf(HARBOUR) !== null);

  // Facet filter by Zone narrows the list.
  await chooseFilter("Work");
  await app.until("only Work projects shown", () => rowOf(BILLING) !== null && rowOf(HARBOUR) === null);
  press(main()?.querySelector<HTMLElement>('button[aria-label="Remove filter Zone: Work"]'));
  await app.until("all zones restored", () => rowOf(HARBOUR) !== null && rowOf(BILLING) !== null);
});

it("supports bulk selection with pointer and keyboard, and confirms before deleting", async () => {
  press(boxOf(HARBOUR));
  expect(chosen()).toEqual(["Harbour"]);
  expect(toolbar()?.textContent).toContain("1 selected");

  // While selecting, clicking another row body selects it instead of opening its dialog.
  press(bodyOf(BILLING));
  expect(chosen()).toEqual(["Harbour", "Billing"]);
  expect(dialog()).toBeUndefined();
  expect(toolbar()?.textContent).toContain("2 selected");

  // Bulk delete opens the confirmation dialog (#114) and never deletes before confirmation.
  const beforeRemoves = app.server.asked("projects.remove").length;
  press(toolbar()?.querySelector<HTMLElement>('button[aria-label="Delete selected projects"]'));
  await app.until("bulk delete dialog", () => dialog()?.textContent.includes("Delete 2 projects?") === true);
  expect(app.server.asked("projects.remove")).toHaveLength(beforeRemoves);
  await app.press("Cancel");
  await app.until("dialog closed", () => dialog() === undefined);

  // Escape clears selection from a focused row.
  bodyOf(HARBOUR)?.focus();
  key("Escape");
  expect(chosen()).toEqual([]);
  expect(toolbar()).toBeNull();

  // Space toggles selection on focused row, Cmd/Ctrl+A selects all visible rows.
  bodyOf(HARBOUR)?.focus();
  key(" ");
  expect(chosen()).toEqual(["Harbour"]);
  key("a", { ctrlKey: true });
  expect(chosen()).toEqual(["Harbour", "Docks", "Billing", "Invoices"]);
});

it("provides a row menu button for project actions", async () => {
  await app.press("More for Billing");
  await app.sees("Rename");
  expect(allHere("[role=menuitem]").map((item) => item.textContent)).toContain("Delete…");
  app.key("Escape");
});

it("shows a link inside nested done groups on the page and in settings", async () => {
  const link = `/projects?row=${encodeURIComponent(BERTH)}`;
  window.history.pushState(null, "", link);
  await app.until("linked project", () => rowOf(BERTH) !== null);
  press(boxOf(DOCKS));
  press(bodyOf(BERTH), { shiftKey: true });
  expect(chosen()).toEqual(["Docks", "Pier", "Berth"]);

  window.history.pushState(null, "", `${link}&projectSettings=${encodeURIComponent(HARBOUR)}`);
  await app.until("linked project in settings", () => allHere(`[role=dialog] [data-setting="${BERTH}"]`).length > 0);

  window.history.pushState(null, "", "/projects");
  await app.until("done groups closed again", () => dialog() === undefined && rowOf(PIER) === null);
});

it("unfolds nested projects inside project settings", async () => {
  press(bodyOf(HARBOUR));
  await app.sees("New project inside");
  expect(dialog()?.querySelector('[aria-label="Fold Docks"]')?.getAttribute("aria-expanded")).toBe("true");
  expect(dialog()?.querySelector(`[data-setting="${PIER}"]`)).toBeNull();
  await app.press("1 done");
  await app.until("nested done projects", () => dialog()?.textContent.includes("Pier") === true);
  expect(dialog()?.querySelector('[aria-label="Fold Pier"]')?.getAttribute("aria-expanded")).toBe("true");
  expect(dialog()?.querySelector(`[data-setting="${BERTH}"]`)).toBeNull();

  await app.fill("Search settings", "Docks");
  await app.until("matching project", () => allHere(`[role=dialog] [data-setting="${DOCKS}"][data-found]`).length > 0);
  expect(dialog()?.textContent).toContain("Docks");
  window.history.pushState(null, "", "/projects");
  await app.until("projects again", () => dialog() === undefined);
});

it("offers Reopen for a settled child even with its open parent selected", async () => {
  await setWords("Docks");
  expect(rowOf(DOCKS)?.querySelector("button[data-fold]")).toBeNull();
  expect(main()?.querySelectorAll(`[data-setting="${BERTH}"]`)).toHaveLength(1);
  press(boxOf(DOCKS));
  press(boxOf(PIER));
  expect(chosen()).toEqual(["Docks", "Pier"]);
  await app.press("More for selected projects");
  await app.sees("Move…");
  expect(allHere("[role=menuitem]").map((item) => item.textContent)).toContain("Reopen");
  await app.press("Reopen");
  await app.until("child reopened", () =>
    app.server.asked("projects.update").some(({ projectId, settled }) => projectId === PIER && settled === false),
  );
});

it("snoozes a selected child as well as its parent", async () => {
  press(boxOf(HARBOUR));
  press(boxOf(DOCKS));
  await app.press("More for selected projects");
  await app.press("Snooze…");
  await app.press("Save");
  await app.until("saved", () => dialog() === undefined && toolbar() === null);
  expect(
    app.server
      .asked("projects.update")
      .filter(({ snoozedUntil }) => snoozedUntil !== undefined)
      .map(({ projectId }) => projectId),
  ).toEqual([HARBOUR, DOCKS]);
});

it("returns to the tree when the sidebar takes over the zone filter", async () => {
  await chooseFilter("Personal");
  await app.until("only Personal", () => rowOf(BILLING) === null);
  press(document.querySelector<HTMLElement>("[data-app-sidebar] [aria-label^='Zone: ']"));
  await app.until("zones", () => document.querySelector("[role=menuitemradio]") !== null);
  press(allHere("[role=menuitemradio]").find(({ textContent }) => textContent.startsWith("Work")));
  await app.until("Work", () => rowOf(HARBOUR) === null && rowOf(BILLING) !== null);
  expect(rowOf(BILLING)?.querySelector('[aria-label="Fold Billing"]')).not.toBeNull();
});

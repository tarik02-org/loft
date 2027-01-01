import { openApp } from "./app.ts";
import { typeInto } from "./draw.ts";
import {
  ACTIVE_THREAD,
  DEEP_L4_THREAD,
  INITIAL_THREADS,
  LOFT,
  makeSidebarTreeFixture,
  SETTLED_COUNT,
  TOP_SETTLED_COUNT,
} from "./sidebarTreeFixture.ts";

import { flushSync } from "react-dom";
import { beforeAll, expect, it } from "vite-plus/test";

// Desktop sidebar: bounded-depth lazy expansion, active-route auto-expansion,
// and lazy paginated Settled (top-level & nested) with Load more + View all.

const fixture = makeSidebarTreeFixture();
let app: Awaited<ReturnType<typeof openApp>>;

const nav = () => document.querySelector<HTMLElement>("nav[aria-label=Projects]");
const navLinks = () => [...(nav()?.querySelectorAll<HTMLAnchorElement>("a") ?? [])];
const navLinkText = () => navLinks().map((a) => a.textContent);
const navButtons = () => [...(nav()?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
const findNavButton = (match: (text: string) => boolean) => navButtons().find((b) => match(b.textContent));

const press = (element: HTMLElement | null | undefined) => {
  flushSync(() => {
    element?.click();
  });
};

beforeAll(async () => {
  app = await openApp([...INITIAL_THREADS], (server) => {
    server.answer("projects.list", () => fixture.projects);
    server.answer("projects.some", ({ projectIds }) => fixture.projects.filter(({ id }) => projectIds.includes(id)));
    server.answer("threads.list", () => fixture.threads);
    server.answer("threads.older", () => fixture.older);
    server.answer("threads.some", ({ threadIds }) =>
      threadIds.flatMap((id) => {
        const found = fixture.threads.find((t) => t.id === id) ?? fixture.hiddenThreads.get(id);
        return found === undefined ? [] : [found];
      }),
    );
    server.answer("projects.kept", () => []);
  });
  await app.open(ACTIVE_THREAD);
  await app.until("sidebar ready", () => nav()?.textContent.includes("Loft") === true);
});

it("bounds initial depth, bubbles unread indicator, expands lazily, and auto-expands active ancestors", async () => {
  // Level 1 (Loft) is unfolded so Level 2 (Sidebar) is shown, while Level 3 (Tree) and Level 4 (l4) stay collapsed.
  expect(navLinkText().some((text) => text.includes("Sidebar"))).toBe(true);
  expect(navLinkText().some((text) => text.includes("Tree"))).toBe(false);
  expect(navLinkText().some((text) => text.includes("l4"))).toBe(false);

  // Unread leaf bubbles up onto collapsed Level 2's fold chevron.
  const unfoldSidebar = nav()?.querySelector<HTMLButtonElement>('button[aria-label="Unfold Sidebar"]');
  expect(unfoldSidebar).not.toBeNull();
  expect(unfoldSidebar?.getAttribute("aria-expanded")).toBe("false");
  expect(unfoldSidebar?.querySelector("span > span")).not.toBeNull();

  // Unfolding Level 2 reveals Level 3, while Level 4 stays folded until unfolded.
  press(unfoldSidebar);
  await app.until("level 3 unfolded", () => navLinkText().some((text) => text.includes("Tree")));
  expect(navLinkText().some((text) => text.includes("l4"))).toBe(false);

  // Fold Level 2 back, then navigate directly to l4 -> ancestors auto-expand.
  press(nav()?.querySelector<HTMLButtonElement>('button[aria-label="Fold Sidebar"]'));
  await app.until("level 3 folded again", () => !navLinkText().some((text) => text.includes("Tree")));

  await app.open(DEEP_L4_THREAD);
  await app.until(
    "active path auto-expanded",
    () => navLinkText().some((text) => text.includes("Tree")) && navLinkText().some((text) => text.includes("l4")),
  );

  await app.open(ACTIVE_THREAD);
});

it("keeps 200 nested settled rows unloaded while collapsed, paginates with Load more, and View all opens filtered Projects", async () => {
  // While collapsed: shows accurate count (200 settled), renders 0 nested settled rows, and fetches 0 settled threads.
  const nestedToggle = findNavButton((text) => text === `${SETTLED_COUNT} settled`);
  expect(nestedToggle).toBeDefined();
  expect(navLinkText().filter((text) => text.includes("Nested task"))).toHaveLength(0);
  const fetchedBefore = app.server.asked("threads.some").flatMap(({ threadIds }) => threadIds);
  expect(fetchedBefore.filter((id) => id.startsWith("nested-thread-"))).toHaveLength(0);

  // Expanding loads ONLY page 1 (15 newest items: Nested task 200 down to 186) + Load more + View all.
  press(nestedToggle);
  await app.until("first page of nested settled", () =>
    navLinkText().some((text) => text.includes(`Nested task ${SETTLED_COUNT}`)),
  );
  const page1 = navLinkText().filter((text) => text.includes("Nested task"));
  expect(page1).toHaveLength(15);
  expect(page1[0]).toContain(`Nested task ${SETTLED_COUNT}`);
  expect(page1[14]).toContain(`Nested task ${SETTLED_COUNT - 14}`);

  await app.until("page 1 threads fetched", () => {
    const ids = app.server.asked("threads.some").flatMap(({ threadIds }) => threadIds);
    return ids.filter((id) => id.startsWith("nested-thread-")).length === 15;
  });
  const fetchedPage1 = app.server
    .asked("threads.some")
    .flatMap(({ threadIds }) => threadIds)
    .filter((id) => id.startsWith("nested-thread-"));
  expect(fetchedPage1).toHaveLength(15);

  // Load more advances to page 2 (30 items: down to Nested task 171).
  const loadMore = findNavButton((text) => text === "Load more");
  expect(loadMore).toBeDefined();
  press(loadMore);
  await app.until(
    "second page loaded",
    () => navLinkText().filter((text) => text.includes("Nested task")).length === 30,
  );
  expect(navLinkText().some((text) => text.includes(`Nested task ${SETTLED_COUNT - 29}`))).toBe(true);
  expect(navLinkText().some((text) => text.includes(`Nested task ${SETTLED_COUNT - 30}`))).toBe(false);

  // View all navigates to /projects?status=settled&parent=<loft> with both filter chips applied.
  const viewAll = navLinks().find((a) => a.textContent === "View all");
  expect(viewAll).toBeDefined();
  press(viewAll);
  await app.until("projects page filtered to settled inside Loft", () => {
    const main = document.querySelector("main");
    const params = new URLSearchParams(window.location.search);
    return (
      window.location.pathname === "/projects" &&
      params.get("status") === "settled" &&
      params.get("parent") === LOFT &&
      main?.querySelector('[aria-label="Remove filter Status: Settled"]') !== null &&
      main?.querySelector('[aria-label="Remove filter Inside: Loft"]') !== null &&
      main?.querySelectorAll('[data-setting^="nested-settled-"]').length === 50 &&
      main.textContent.includes(`Load more (${SETTLED_COUNT - 50} remaining)`)
    );
  });

  // Typing search words and then removing the status filter chip preserves the search text and parent scope.
  const searchInput = document.querySelector<HTMLInputElement>('main input[aria-label="Search projects"]');
  expect(searchInput).not.toBeNull();
  if (searchInput !== null) {
    flushSync(() => {
      typeInto(searchInput, "Sidebar");
    });
  }
  await app.until("search typed", () => searchInput?.value === "Sidebar");
  press(document.querySelector<HTMLElement>('main button[aria-label="Remove filter Status: Settled"]'));
  await app.until("status filter removed", () => new URLSearchParams(window.location.search).get("status") === null);
  expect(new URLSearchParams(window.location.search).get("parent")).toBe(LOFT);
  expect(document.querySelector<HTMLInputElement>('main input[aria-label="Search projects"]')?.value).toBe("Sidebar");

  // Top-level Settled: collapsed renders 0 top-settled rows; expanding renders 15 + Load more + View all.
  const topToggle = findNavButton((text) => text === `Settled${TOP_SETTLED_COUNT}`);
  expect(topToggle).toBeDefined();
  expect(navLinkText().filter((text) => text.includes("Top settled"))).toHaveLength(0);
  press(topToggle);
  await app.until(
    "top settled page 1",
    () => navLinkText().filter((text) => text.includes("Top settled")).length === 15,
  );
  expect(navLinkText().some((text) => text.includes(`Top settled ${TOP_SETTLED_COUNT}`))).toBe(true);
  expect(navLinkText().some((text) => text.includes(`Top settled ${TOP_SETTLED_COUNT - 15}`))).toBe(false);
});

it("keeps an active settled child past page 1 visible when expanding nested Settled without duplicating it on Load more", async () => {
  const openNested = findNavButton((text) => text === `${SETTLED_COUNT} settled`);
  if (openNested?.getAttribute("aria-expanded") === "true") {
    press(openNested);
    await app.until("nested collapsed", () => openNested.getAttribute("aria-expanded") === "false");
  }

  // Navigate to the 16th settled child (Nested task 185, just past page 1 of 15).
  const sixteenth = `nested-settled-${SETTLED_COUNT - 15}`;
  window.history.pushState(null, "", `/projects/${sixteenth}`);
  await app.until("16th settled child shown while collapsed", () =>
    navLinkText().some((text) => text.includes(`Nested task ${SETTLED_COUNT - 15}`)),
  );

  // Expanding nested Settled keeps Nested task 185 visible alongside page 1 (15 + 1 = 16).
  press(findNavButton((text) => text === `${SETTLED_COUNT} settled`));
  await app.until(
    "16th settled child stays visible after expand",
    () =>
      navLinkText().filter((text) => text.includes(`Nested task ${SETTLED_COUNT - 15}`)).length === 1 &&
      navLinkText().some((text) => text.includes(`Nested task ${SETTLED_COUNT}`)),
  );

  // Load more includes Nested task 185 in page 2 without duplicating it.
  const nestedLoadMore = navButtons().find((b) => b.textContent === "Load more");
  press(nestedLoadMore);
  await app.until(
    "page 2 loaded without duplicate",
    () => navLinkText().filter((text) => text.includes("Nested task")).length === 30,
  );
  expect(navLinkText().filter((text) => text.includes(`Nested task ${SETTLED_COUNT - 15}`))).toHaveLength(1);
});

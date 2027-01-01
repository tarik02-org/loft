import { openApp } from "./app.ts";
import { PHONE, sizePage } from "./page.ts";
import {
  INITIAL_THREADS,
  LOFT,
  makeSidebarTreeFixture,
  SETTLED_COUNT,
  TOP_SETTLED_COUNT,
} from "./sidebarTreeFixture.ts";

import { flushSync } from "react-dom";
import { beforeAll, expect, it } from "vite-plus/test";

// Mobile home (360px): bounded depth, lazy paginated Settled (top-level & nested) with Load more + View all.

sizePage(PHONE);
const fixture = makeSidebarTreeFixture();
let app: Awaited<ReturnType<typeof openApp>>;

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
  await app.until("mobile home ready", () => document.body.textContent.includes("Loft"));
});

const links = () => [...document.querySelectorAll<HTMLAnchorElement>("a")].map((a) => a.textContent);
const settledButtons = () =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].filter((b) => b.textContent.startsWith("Settled"));

it("bounds depth, keeps settled unloaded while collapsed, paginates with Load more, and View all opens filtered Projects", async () => {
  // Bounded depth on mobile: Level 1 (Loft) shows Level 2 (Sidebar), while Level 3 (Tree) stays collapsed.
  expect(links().some((text) => text.includes("Sidebar"))).toBe(true);
  expect(links().some((text) => text.includes("Tree"))).toBe(false);

  // Collapsed nested Settled (200) and top-level Settled (35) render 0 settled rows and fetch 0 settled threads.
  expect(links().filter((text) => text.includes("Nested task"))).toHaveLength(0);
  expect(links().filter((text) => text.includes("Top settled"))).toHaveLength(0);
  const fetchedBefore = app.server.asked("threads.some").flatMap(({ threadIds }) => threadIds);
  expect(fetchedBefore.filter((id) => id.startsWith("nested-thread-") || id.startsWith("top-thread-"))).toHaveLength(0);

  // Expand nested Settled (200) inside Loft -> renders page 1 (15 rows) + Load more + View all.
  const nestedBtn = settledButtons().find((b) => b.textContent.includes(String(SETTLED_COUNT)));
  expect(nestedBtn).toBeDefined();
  expect(settledButtons().some((b) => b.textContent.includes(String(TOP_SETTLED_COUNT)))).toBe(true);
  press(nestedBtn);

  await app.until(
    "mobile nested settled page 1",
    () => links().filter((text) => text.includes("Nested task")).length === 15,
  );
  const loadMore = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (b) => b.textContent === "Load more",
  );
  expect(loadMore).toBeDefined();
  press(loadMore);
  await app.until(
    "mobile nested settled page 2",
    () => links().filter((text) => text.includes("Nested task")).length === 30,
  );

  const viewAll = [...document.querySelectorAll<HTMLAnchorElement>("a")].find((a) => a.textContent === "View all");
  expect(viewAll).toBeDefined();
  press(viewAll);
  await app.until("mobile navigated to filtered projects", () => {
    const main = document.querySelector("main");
    const params = new URLSearchParams(window.location.search);
    return (
      window.location.pathname === "/projects" &&
      params.get("status") === "settled" &&
      params.get("parent") === LOFT &&
      main !== null &&
      main.querySelector('[aria-label="Remove filter Status: Settled"]') !== null &&
      main.querySelector('[aria-label="Remove filter Inside: Loft"]') !== null
    );
  });
});

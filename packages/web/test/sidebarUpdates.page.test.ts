import { openApp } from "./app.ts";

import { ProjectId } from "@loft/domain/Project";
import { queryClient } from "@loft/client/connection/client";
import { queries } from "@loft/client/queries/lists";
import * as homes from "@loft/client/projects/homes";
import { expect, it, vi } from "vite-plus/test";

import * as rows from "../src/components/sidebar/rows.tsx";

const visible = (title: string) =>
  document.querySelector("nav[aria-label=Projects]")?.textContent.includes(title) === true;

it("changes a thread title without drawing the project list again", async () => {
  const rendered = vi.spyOn(rows, "DesktopRow");
  const ids = Array.from({ length: 120 }, (_, i) => `task${i}`);
  const app = await openApp(ids);
  await app.open("task0");
  await app.until("last row", () => visible("task119"));

  queryClient.setQueryData(queries.projects.queryKey, (projects) =>
    projects?.map((project) =>
      project.name === "task119"
        ? { ...project, isNamed: false }
        : project.name === "task0"
          ? { ...project, parentId: ProjectId.make("project of task1") }
          : project,
    ),
  );
  await app.until("unnamed", () =>
    rendered.mock.calls.some(([{ branch }]) => branch.project.name === "task119" && !branch.project.isNamed),
  );

  rendered.mockClear();
  const lists = vi.spyOn(homes, "homesIn");
  queryClient.setQueryData(queries.threads.queryKey, (threads) =>
    threads?.map((thread) => (thread.id === "task119" ? { ...thread, title: "new heading" } : thread)),
  );
  await app.until("updated title", () => visible("new heading"));

  expect(lists.mock.calls.length).toBe(0);
  expect(rendered.mock.calls.length).toBeLessThanOrEqual(2);
});

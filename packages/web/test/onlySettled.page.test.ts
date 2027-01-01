import { openApp } from "./app.ts";

import { projectOf } from "@loft/domain/testing/threads";
import { ZoneId } from "@loft/domain/Zone";
import { expect, it } from "vite-plus/test";

it("asks what plugins keep in projects only once a project row is visible", async () => {
  const app = await openApp(["harbour"], (server) => {
    server.answer("projects.list", () => [
      projectOf("project of harbour", {
        name: "Harbour",
        isNamed: true,
        zoneId: ZoneId.make("personal"),
        settled: true,
      }),
    ]);
    server.answer("projects.kept", () => []);
  });
  window.history.pushState(null, "", "/projects");
  await app.sees("1 settled");
  expect(app.server.asked("projects.kept")).toHaveLength(0);
  await app.press("1 settled");
  await app.until("belongings of the unfolded project", () => app.server.asked("projects.kept").length === 1);
});

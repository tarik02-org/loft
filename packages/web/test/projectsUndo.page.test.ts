import { openApp } from "./app.ts";

import { ProjectId } from "@loft/domain/Project";
import { projectOf } from "@loft/domain/testing/threads";
import { ZoneId } from "@loft/domain/Zone";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";

const row = () => document.querySelector("main [id='project of harbour'], main [data-setting='project of harbour']");

it("brings back all that was settled with a project, also a thread inside that the page does not list", async () => {
  const at = { zoneId: ZoneId.make("personal"), touchedAt: Date.now() };
  const app = await openApp(["harbour", "buoys"], (server) => {
    // The one inside has no name of its own, as a person has only written there.
    server.answer("projects.list", () => [
      projectOf("project of harbour", { ...at, name: "harbour", isNamed: true }),
      projectOf("project of buoys", { ...at, name: "buoys", parentId: ProjectId.make("project of harbour") }),
    ]);
  });
  window.history.pushState(null, "", "/projects");
  await app.until("the project", () => row() !== null);
  expect(document.querySelector("main")?.textContent).not.toContain("buoys");
  flushSync(() => {
    row()?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
  });
  await app.press("Settle");
  await app.press("Undo");
  const reopened = () =>
    app.server.asked("projects.update").flatMap(({ projectId, settled }) => (settled === false ? [projectId] : []));
  await app.until("both to be open", () => reopened().length === 2);
  expect(reopened()).toEqual(["project of harbour", "project of buoys"]);
});

import { oneHere, openApp } from "./app.ts";
import { coding } from "./runningPlugin.ts";

import { PluginId } from "@loft/domain/Plugin";
import { AutomationRpcs } from "@loft/plugin-automation/AutomationRpcs";
import { expect, it } from "vite-plus/test";

const project = () =>
  [...document.querySelectorAll<HTMLElement>("[role=option]")].find((one) => one.textContent.includes("harbour"));

it("has a new automation work with the environments of the project that is chosen for it", async () => {
  const app = await openApp(["harbour", "garden"], (server) => {
    server.answer("plugins.watch", () => [[{ ...coding, id: PluginId.make("automation"), name: "Automations" }]]);
    server.answerFor("automation", AutomationRpcs, { list: () => [] });
  });
  app.workOn("harbour", "builder");
  await app.open("garden");
  window.history.pushState(null, "", "/projects?view=automations");
  await app.press("Add to Automations");
  await app.button("Environments: No environment");
  await app.press("In: new project");
  await app.until("the project", () => project() !== undefined);
  project()?.click();
  await app.until("its environment", () => oneHere("[aria-label^='Environments: builder']") !== null);
  expect(oneHere("[aria-label='Environments: No environment']")).toBeNull();
});

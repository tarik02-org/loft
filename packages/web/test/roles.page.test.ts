import { allHere, openApp } from "./app.ts";
import { MODEL } from "./conversations.ts";
import { typeInto } from "./draw.ts";
import { editableZones } from "./settingsServer.ts";

import { ModelId } from "@loft/domain/Model";
import { expect, it } from "vite-plus/test";

const SONAR = { ...MODEL, id: ModelId.make("demo/sonar"), name: "Sonar" };

const zones = editableZones();
const app = await openApp(["Harbour"], (server) => {
  zones.answer(server);
  server.answer("settings.get", () => ({ roles: { review: { model: MODEL.id, effort: "high" } } }));
  server.answer("providers.models", () => [MODEL, SONAR]);
});

const words = (role: string) =>
  document.querySelector<HTMLInputElement>(`input[aria-label="What it is for: Subagents for ${role}"]`);
const rolesOfWork = () => zones.get("work").settings.roles;

it("gives a role a model and words in a zone, each by itself", async () => {
  window.history.pushState(null, "", "/?settings=general&place=work");
  await app.button("Model of: Subagents for quick work");
  // Words say something to agents only where there is a model.
  expect(words("quick work")).toBeNull();

  await app.press("Model of: Subagents for quick work");
  await app.fill("Search models", "sonar");
  await app.until("only Sonar", () => allHere("[role=option]").length === 1);
  app.key("Enter");
  await app.until("the model of quick work", () => rolesOfWork()?.quick?.model === SONAR.id);
  expect(words("quick work")?.value).toContain("Searching");

  const review = words("review");
  expect(review).not.toBeNull();
  review?.focus();
  if (review !== null) {
    typeInto(review, "Reading what was written");
  }
  review?.blur();
  await app.until("the words of the review", () => rolesOfWork()?.review !== undefined);
  // Its model still comes from above.
  expect(rolesOfWork()).toMatchObject({ review: { purpose: "Reading what was written" }, quick: { model: SONAR.id } });
  expect(rolesOfWork()?.review?.model).toBeUndefined();
});

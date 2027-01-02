import { allHere, oneHere, openApp } from "./app.ts";
import { MODEL } from "./conversations.ts";

import { ModelId } from "@loft/domain/Model";
import type { Profile } from "@loft/domain/Profile";
import { ProfileId } from "@loft/domain/Profile";
import { expect, it } from "vite-plus/test";

const opus = { ...MODEL, id: ModelId.make("harbour/opus"), provider: "harbour", name: "Opus" };
const haiku = { ...MODEL, id: ModelId.make("demo/haiku"), name: "Haiku" };
const reader: Profile = {
  id: ProfileId.make("reader"),
  name: "Reader",
  model: haiku.id,
  engine: MODEL.engine,
  effort: null,
  compactAt: null,
  maxSteps: null,
  options: {},
};
let careful: Profile = {
  ...reader,
  id: ProfileId.make("careful"),
  name: "Careful",
  model: MODEL.id,
  next: { profile: reader.id },
};

let mixed: Profile = {
  ...careful,
  id: ProfileId.make("mixed"),
  name: "Mixed",
  targets: [{ profile: reader.id }],
};

const app = await openApp(["Harbour"], (server) => {
  server.answer("harnesses.kinds", () => []);
  server.answer("handover.ways", () => []);
  server.answer("providers.health", () => []);
  server.answer("providers.models", () => [MODEL, opus, haiku]);
  server.answer("profiles.list", () => [careful, reader, mixed]);
  server.answer("profiles.update", ({ profileId, ...profile }) => {
    if (profileId === mixed.id) {
      mixed = { id: profileId, ...profile };
      return mixed;
    }
    careful = { id: profileId, ...profile };
    return careful;
  });
});

it("does not turn a single target into a chain on an unrelated edit when both fields are present", async () => {
  window.history.pushState(null, "", "/?settings=profiles");
  await app.press("Mixed");
  await app.button("Save");
  await app.fill("Hard problems, expensive", "Small problems");
  await app.press("Save");
  await app.until("updated purpose", () => mixed.purpose === "Small problems");
  expect(mixed.targets).toEqual([{ profile: reader.id }]);
  expect(mixed.next).toEqual({ profile: reader.id });
  expect(mixed.strategy).toBeUndefined();
});

it("keeps a legacy fallback when adding a model, moving it first and balancing new threads", async () => {
  window.history.pushState(null, "", "/?settings=profiles");
  await app.press("Careful");
  await app.button("Save");
  expect(oneHere('[aria-label="Target order"]')?.textContent).toContain("Reader");

  await app.press("One project");
  await app.fill("Hard problems, expensive", "Hard problems");
  await app.press("Save");
  await app.until("updated purpose", () => careful.purpose === "Hard problems");
  expect(careful.next).toEqual({ profile: reader.id });
  expect(careful.projectId).toBeDefined();
  expect(careful.targets).toBeUndefined();

  await app.press("Careful");
  await app.press("Targets: Add target");
  await app.fill("Search targets", "harbour");
  await app.until("only Opus", () => {
    const rows = allHere("[role=option]");
    return rows.length === 1 && rows[0]?.textContent.includes("Opus") === true;
  });
  app.key("Enter");
  await app.press("Move Opus up");
  await app.press("Move Opus up");
  await app.press("Load balance");
  await app.press("Save");
  await app.until("updated profile", () => careful.strategy === "balance");
  expect(careful.model).toBe(opus.id);
  expect(careful.targets).toEqual([MODEL.id, { profile: reader.id }]);
  expect(careful.next).toBeUndefined();

  await app.press("Careful");
  await app.press("By limits");
  await app.press("Save");
  await app.until("balanced by limits", () => careful.strategy === "mostLeft");

  await app.press("Careful");
  await app.press("Remove Echo");
  await app.press("Failover");
  await app.press("Save");
  await app.until("only the profile left as backup", () => careful.targets?.length === 1);
  expect(careful.targets).toEqual([{ profile: reader.id }]);
  expect(careful.strategy).toBe("failover");

  await app.press("Careful");
  await app.press("Remove Reader");
  await app.press("Save");
  await app.until("one target", () => (careful.targets?.length ?? 0) === 0);
  expect(careful.targets).toBeUndefined();
  expect(careful.strategy).toBeUndefined();
  expect(careful.next).toBeUndefined();
});

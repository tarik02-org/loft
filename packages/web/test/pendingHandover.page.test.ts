import { agent, openApp, user } from "./app.ts";

import { EngineId } from "@loft/domain/Engine";
import type { HandoverPreview } from "@loft/domain/Handover";
import { ModelId } from "@loft/domain/Model";
import { expect, it } from "vite-plus/test";

import { MODEL } from "./conversations.ts";

const PREVIEW: HandoverPreview = {
  engine: "Pi",
  because: "engine",
  from: { engine: MODEL.engine, name: "Demo", model: MODEL.id, effort: null, profile: null },
  upTo: 2,
  options: [{ id: "record", name: "Record", tokens: 12_000, cost: 0.05, options: {}, details: { isWhole: true } }],
  way: "record",
  said: null,
  missing: null,
};

const app = await openApp(["switched", "same"], (server) => {
  server.answer("handover.preview", ({ threadId }) => (threadId === "switched" ? PREVIEW : null));
  server.answer("providers.models", () => [
    MODEL,
    { ...MODEL, id: ModelId.make("pi/one"), engine: EngineId.make("pi") },
  ]);
});

it("says at the end of a thread what its next message brings about, and takes that back", async () => {
  app.say("switched", "idle", [user("First."), agent("Answer to it.")]);
  await app.open("switched");
  await app.sees("Demo → Pi · Record · ~12K tokens, about $0.05");
  await app.press("Demo → Pi · Record · ~12K tokens, about $0.05");
  await app.sees("gets the whole thread as text");
  await app.press("Back to Demo");
  await app.until("the engine of before to be asked for", () => app.server.asked("threads.update").length > 0);
  expect(app.server.asked("threads.update").at(-1)).toEqual({
    threadId: "switched",
    model: MODEL.id,
    engine: MODEL.engine,
    effort: null,
    handover: null,
  });
});

it("says nothing where nothing is handed over", async () => {
  app.say("same", "idle", [user("First."), agent("Answer to that.")]);
  await app.open("same");
  await app.sees("Answer to that.");
  await app.until("the preview to be read", () =>
    app.server.asked("handover.preview").some(({ threadId }) => threadId === "same"),
  );
  expect(app.count("→")).toBe(0);
});

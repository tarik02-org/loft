import { agent, openApp, user, wordsOf } from "./app.ts";

import { EngineId } from "@loft/domain/Engine";
import type { HandoverPreview } from "@loft/domain/Handover";
import { ModelId } from "@loft/domain/Model";
import { expect, it } from "vite-plus/test";

import { MODEL } from "./conversations.ts";

const PREVIEW: HandoverPreview = {
  engine: "Pi",
  because: "engine",
  from: { engine: MODEL.engine, name: "Demo", model: MODEL.id, effort: null, speed: "fast", profile: null },
  upTo: 2,
  options: [{ id: "record", name: "Record", tokens: 12_000, cost: 0.05, options: {}, details: { isWhole: true } }],
  way: "record",
  said: null,
  missing: null,
};

const app = await openApp(["switched", "same", "changed"], (server) => {
  server.answer("handover.preview", ({ threadId }) => (threadId === "switched" ? PREVIEW : null));
  server.answer("providers.models", () => [
    { ...MODEL, speeds: ["normal", "fast"] },
    { ...MODEL, id: ModelId.make("pi/one"), name: "One", provider: "pi", engine: EngineId.make("pi") },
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
    speed: "fast",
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

it("shows the harness and the model from the picker in one line", async () => {
  app.say("changed", "idle", [
    user("Start."),
    agent("Ready."),
    { _tag: "Choice", engine: MODEL.engine, model: MODEL.id, effort: null },
    user("First."),
    agent("First answer."),
    { _tag: "Handover", engine: "Pi", because: "engine", how: "Record", way: "record" },
    { _tag: "Choice", engine: EngineId.make("pi"), model: ModelId.make("pi/one"), effort: "high" },
    user("Next."),
    agent("Next answer."),
  ]);
  await app.open("changed");
  await app.sees("Next answer.");
  const row = app.rowSaying("High reasoning");
  expect(row && wordsOf(row)).toContain("Echo (demo · Demo) → One (pi · Pi) · High reasoning");
  expect(row?.querySelectorAll("svg")).toHaveLength(6);
  expect(app.count("Pi continues from this thread")).toBe(0);
});

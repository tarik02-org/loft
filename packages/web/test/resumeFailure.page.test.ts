import { PHONE, sizePage } from "./page.ts";
import { agent, allHere, openApp, user } from "./app.ts";

import { itemAt, turnOf } from "@loft/client/testing/turns";
import { EngineId } from "@loft/domain/Engine";
import { ModelId } from "@loft/domain/Model";
import { BranchId } from "@loft/domain/Thread";
import type { ThreadState, Turn } from "@loft/domain/Thread";
import { beforeAll, expect, it } from "vite-plus/test";

let app: Awaited<ReturnType<typeof openApp>>;
const limit = { resetsAt: Date.now() + 3_600_000 };
const refusal = { _tag: "Failure", text: "Free usage limit reached." } as const;
const blocked = { _tag: "Failure", text: "Couldn't continue. Echo: rate limit.", limit, isFailover: true } as const;
const restart = itemAt(4, { _tag: "Restart", calls: [], said: [], after: "failed" });

const state = (id: string, value: ThreadState) =>
  app.server.tell("threads.events", [{ _tag: "State", state: value }], ({ threadId }) => threadId === id);

const turns = (id: string, after: number, turn: Turn) =>
  app.server.tell(
    "threads.events",
    [{ _tag: "Turns", branchId: BranchId.make(`${id} 1`), after, turns: [turn] }],
    ({ threadId }) => threadId === id,
  );

beforeAll(async () => {
  sizePage(PHONE);
  app = await openApp(["blocked", "refused", "success"], (server) => {
    server.answer("threads.goOn", ({ threadId }) => state(threadId, "running"));
  });
});

it("keeps the limit in place while Resume now finds the same model still cooling", async () => {
  const id = "blocked";
  app.say(id, "failed", [user("Work."), refusal, blocked]);
  app.know(id, { held: 1, engine: null });
  await app.open(id);

  const resume = await app.button("Resume now");
  await app.press("Resume now");
  await app.button("Stop");
  expect(app.rowSaying(blocked.text)).toBeUndefined();
  expect(resume.isConnected).toBe(true);
  expect(resume.hasAttribute("disabled")).toBe(true);
  expect(app.count("The agent didn't get the last message")).toBe(1);

  turns(id, 3, turnOf([itemAt(4, blocked)], { first: 1, state: "failed" }));
  state(id, "failed");
  await app.button("Continue");
  expect(await app.button("Resume now")).toBe(resume);
  expect(resume.hasAttribute("disabled")).toBe(false);
  expect(app.rowSaying(blocked.text)).toBeUndefined();
  expect(app.count(refusal.text)).toBe(1);
});

async function switchModel(id: string) {
  app.say(id, "failed", [user("Work."), refusal]);
  app.know(id, { engine: null });
  await app.open(id);

  await app.press("Continue");
  await app.button("Stop");
  expect(app.rowSaying(refusal.text)).toBeUndefined();
  expect(app.count(refusal.text)).toBe(1);

  const choice = itemAt(3, {
    _tag: "Choice",
    engine: EngineId.make("demo"),
    model: ModelId.make("demo/spare"),
    effort: null,
  });
  turns(id, 2, turnOf([choice], { first: 1, state: "failed" }));
  turns(id, 3, turnOf([restart], { state: "running", ordinal: 2, endedAt: null }));
  await app.sees("Thinking");
  await app.until(
    "the first refusal in history alone",
    () => app.rowSaying(refusal.text) !== undefined && app.count(refusal.text) === 1,
  );
}

it("does not flash the next model's refusal in the conversation before the thread ends", async () => {
  const id = "refused";
  await switchModel(id);
  turns(id, 4, turnOf([itemAt(5, refusal)], { first: 4, ordinal: 2, state: "failed" }));
  await app.misses("Thinking");
  expect(app.count(refusal.text)).toBe(1);

  state(id, "failed");
  await app.button("Continue");
  expect(app.count(refusal.text)).toBe(2);
  expect(allHere('main [data-anchor] [aria-label="Copy error"]')).toHaveLength(1);
});

it("leaves just the original refusal in history when another model answers", async () => {
  const id = "success";
  await switchModel(id);
  turns(id, 4, turnOf([itemAt(5, agent("Done."))], { first: 4, ordinal: 2, state: "done" }));
  state(id, "idle");
  await app.sees("Done.");
  expect(app.count(refusal.text)).toBe(1);
  expect(app.rowSaying(refusal.text)).toBeDefined();
});

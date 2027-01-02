import { agentName } from "@loft/domain/replies";
import { ThreadId } from "@loft/domain/Thread";
import { beforeAll, expect, it } from "vite-plus/test";

import { agent, openApp, user } from "./app.ts";

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["forecast", "tides", "lamp"]);
});

it("keeps another agent's message between steps, with a way back to its thread", async () => {
  app.say("forecast", "idle", [
    user("Check the forecast"),
    agent("Checking the wind"),
    user("High water at noon.\n\nUse the eastern channel.", {
      from: "agent",
      by: { threadId: ThreadId.make("tides"), title: "Tide tables", isAwaited: false },
    }),
    agent("Leave at eleven"),
  ]);
  await app.open("forecast");
  await app.sees("Leave at eleven");

  const mail = app.rowSaying("High water");
  expect(mail?.querySelector("h3")?.textContent).toBe("Agent");
  expect(app.rowsInSight().join(" ")).toMatch(/Checking the wind.*High water.*Leave at eleven/s);
  const fold = mail?.querySelector<HTMLButtonElement>("button[aria-expanded=false]");
  expect(fold).toBeTruthy();
  fold?.click();
  await app.until(
    "the full message",
    () => mail?.querySelector("p:last-child")?.textContent === "Use the eastern channel.",
  );
  expect(mail?.querySelector('[aria-label="Copy message"]')).toBeTruthy();

  const sender = [...(mail?.querySelectorAll("button") ?? [])].find((button) => button.textContent === "Tide tables");
  sender?.click();
  await app.comesTo("tides");
});

it("folds the question of another agent and its answer to one row, apart from the words for the person", async () => {
  const pier = ThreadId.make("00000000-0000-4000-8000-0000000000a1");
  app.say("lamp", "idle", [
    user("Is the lamp lit? The needle moves.", {
      from: "agent",
      by: { threadId: pier, title: "Pier", isAwaited: true },
    }),
    agent(`The lamp needs oil.\n\n<reply to="${agentName(pier)}">It is, by the needle.</reply>`),
  ]);
  await app.open("lamp");
  await app.sees("The lamp needs oil.");

  const mail = app.rowSaying("Is the lamp lit?");
  expect(mail?.textContent).toContain("Answered");
  expect(app.count("It is, by")).toBe(0);
  expect(app.count("<reply")).toBe(0);

  app.server.answer("search.inThread", () => [{ place: { _tag: "Text", position: 2 }, count: 1 }]);
  app.key("f", { ctrlKey: true });
  await app.fill("Find in the thread", "needle");
  await app.sees("It is, by the needle.");
  await app.until("the mark", () => app.marked("current")[0] === "needle");
});

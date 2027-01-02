import { agentName } from "@loft/domain/replies";
import { ThreadId } from "@loft/domain/Thread";
import { beforeAll, expect, it } from "vite-plus/test";

import { agent, openApp, user } from "./app.ts";

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["forecast", "tides", "lamp", "buoys"]);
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
  await app.press("Close");
});

const reference = (threadId: ThreadId, position: number, words = "all of it") =>
  ({ threadId, position, path: "/text", words, start: 0, end: words.length, who: "agent", at: 0 }) as const;

it("finds and cites in an answer to two agents only what one of them was told", async () => {
  const asked = [
    { threadId: ThreadId.make("00000000-0000-4000-8000-0000000000a1"), title: "Pier", isAwaited: true },
    { threadId: ThreadId.make("00000000-0000-4000-8000-0000000000b2"), title: "Crane", isAwaited: true },
  ] as const;
  const [pier, crane] = asked.map(({ threadId }) => agentName(threadId));
  app.say("buoys", "idle", [
    user("Is the red one lit?", { from: "agent", by: asked[0] }),
    user("Which one drifts?", { from: "agent", by: asked[1] }),
    agent(
      `They need paint.\n\n<reply to="${pier}">It is.</reply>\n<reply to="${crane}">The green anchor slips.</reply>\n\nI buy it.`,
    ),
  ]);
  await app.open("buoys");
  await app.sees("They need paint.");

  app.server.answer("search.inThread", () => [{ place: { _tag: "Text", position: 3 }, count: 1 }]);
  app.key("f", { ctrlKey: true });
  await app.fill("Find in the thread", "anchor");
  await app.until("the mark", () => app.marked("current")[0] === "anchor");

  app.server.answer("references.find", ({ threadId, place, words }) => reference(threadId, place.position, words));
  app.server.answer("references.read", ({ threadId, position }) => ({
    reference: reference(threadId, position),
    place: { _tag: "Text", position },
    nth: 0,
    isWhole: false,
    branchId: null,
  }));
  const wanted = () => app.server.asked("references.find").map(({ words }) => words);
  const reply = (words: string) =>
    [...(app.rowSaying(words)?.querySelectorAll<HTMLButtonElement>('button[aria-label="Reply"]') ?? [])]
      .at(-1)
      ?.click();
  reply("The green anchor slips.");
  await app.until("the answer", () => wanted().at(-1) === "The green anchor slips.");
  reply("They need paint.");
  await app.until("the words for the person", () => wanted().length === 3);
  expect(wanted()).toEqual(["The green anchor slips.", "They need paint.", "I buy it."]);
});

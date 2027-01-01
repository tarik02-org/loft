import { ThreadId } from "@loft/domain/Thread";
import { expect, it } from "vite-plus/test";

import { agent, openApp, user } from "./app.ts";

it("keeps another agent's message between steps, with a way back to its thread", async () => {
  const app = await openApp(["forecast", "tides"]);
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

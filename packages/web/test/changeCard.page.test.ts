import type { Ask } from "@loft/domain/Request";
import { ProjectId } from "@loft/domain/Project";
import { RequestId } from "@loft/domain/Request";
import { expect, it } from "vite-plus/test";

import { allHere, calls, oneHere, openApp, user } from "./app.ts";

// The card with a change that an agent proposes: where it counts is the person's choice, and it can be taken back.

const project = { _tag: "Project", projectId: ProjectId.make("harbour") } as const;
const everywhere = { _tag: "Everywhere" } as const;
const ask: Ask = {
  _tag: "Change",
  of: {
    _tag: "Setting",
    page: "general",
    row: "part:settle",
    title: "Settle automatically",
    change: { settleAfterDays: 14 },
    value: "14 days",
  },
  why: "They **settle** too soon",
  places: [
    { at: project, name: "Harbour", value: "7 days", source: null, before: { settleAfterDays: null } },
    {
      at: everywhere,
      name: "Everywhere",
      value: "30 days",
      source: { kind: "global", id: "global", name: "Everywhere" },
      before: { settleAfterDays: 30 },
    },
  ],
};

const app = await openApp(["harbour"]);

it("shows what the chosen place says now, changes it there, and takes it back", async () => {
  app.server.answer("requests.answer", app.settle);
  app.server.answer("requests.undo", () => undefined);
  app.say("harbour", "running", [user("Too soon"), calls("call", "propose_setting", {})]);
  app.ask("harbour", "call", ask);
  await app.open("harbour");
  await app.sees("7 days · default");

  oneHere('[aria-label="Where it counts"]')?.click();
  await app.until("the places", () => allHere('[role="option"]').length === 2);
  allHere('[role="option"]')[1]?.click();
  await app.sees("30 days · from Everywhere");
  await app.press("Change");
  await app.sees("You agreed to change “Settle automatically” to 14 days · Everywhere");
  const requestId = RequestId.make("harbour call");
  expect(app.server.asked("requests.answer")).toEqual([{ requestId, answer: { _tag: "Changed", at: everywhere } }]);

  await app.press("Undo");
  await app.until("the undo", () => app.server.asked("requests.undo").length === 1);
}, 60_000);

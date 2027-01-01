import { agent, allHere, openApp, user } from "./app.ts";

import { GLANCE } from "@loft/domain/Glance";
import { ProjectId } from "@loft/domain/Project";
import { BranchId } from "@loft/domain/Thread";
import type { PendingInstructions, ThreadContext } from "@loft/domain/ThreadContext";
import { NOTHING_SPENT } from "@loft/domain/Usage";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";

// Pending instruction updates appear calmly in the thread banner and Context tab until delivered or reverted;
// once delivered in a turn's <context>, an expandable timeline note records what the agent received.

const PROJECT = ProjectId.make("project of Harbour");
let pending: PendingInstructions | null = null;
const contextParts: ThreadContext["parts"] = [
  {
    place: "instructions",
    id: "loft/role",
    source: { kind: "loft", name: "Loft" },
    title: "How Loft works",
    size: 400,
    state: "here",
    problem: null,
    handover: null,
    toldAt: 1,
  },
];

const app = await openApp(["Harbour", "Coast", "Docks"], (server) => {
  server.answer("context.pendingInstructions", () => pending);
  server.answer("context.follow", () => [{ branchId: BranchId.make("first"), position: 1 }]);
  server.answer("context.thread", () => ({
    parts: contextParts,
    conversation: [{ kind: "person", count: 1, size: 40 }],
    summedUp: 0,
  }));
  server.answer("context.part", () => "System instructions.");
  server.answer("usage.thread", () => ({
    context: 400,
    window: 200_000,
    dearerAbove: null,
    compactsAt: 160_000,
    canCompact: false,
    sumsUpFirstFrom: null,
    total: NOTHING_SPENT,
    subagents: NOTHING_SPENT,
  }));
});

const notifyProjectChange = () => {
  app.server.tell("changes.watch", [[{ topic: "projects", ids: [PROJECT] }]]);
};

const clickFound = async (what: string, find: () => HTMLElement | undefined) => {
  let found: HTMLElement | undefined;
  await app.until(what, () => {
    found = find();
    return found !== undefined;
  });
  flushSync(() => {
    found?.click();
  });
};

it("shows a calm expandable pending banner on instruction change and hides it on revert", async () => {
  app.say("Harbour", "idle", [user("hello"), agent("hi")]);
  await app.open("Harbour");
  await app.sees("hi");
  expect(app.count("Instructions updated")).toBe(0);

  pending = {
    text: "The instructions for this conversation have changed.\n\n## Instructions: project Harbour\n\nUse spaces.",
    cleared: false,
  };
  notifyProjectChange();

  await app.sees("Instructions updated");
  await app.sees("Will apply on the next turn.");
  expect(app.count("Use spaces.")).toBe(0);

  await app.press("Show all");
  await app.sees("Use spaces.");
  await app.press("Show less");

  // Reverting back to match hides the banner automatically.
  pending = null;
  notifyProjectChange();
  await app.misses("Will apply on the next turn.");
  expect(app.count("Instructions updated")).toBe(0);
});

it("shows the inherited update after moving a project and clears it when moved back", async () => {
  app.moveUnder("Harbour", "Docks");
  pending = { text: "Use the Coast style.", cleared: false };
  app.moveUnder("Harbour", "Coast");
  await app.sees("Will apply on the next turn.");
  await app.press("Show all");
  await app.sees("Use the Coast style.");

  pending = null;
  app.moveUnder("Harbour", "Docks");
  await app.misses("Will apply on the next turn.");
  await app.misses("Use the Coast style.");
  expect(app.count("Instructions updated")).toBe(0);
});

it("renders an expandable delivered timeline note and shows pending state in the Context tab", async () => {
  app.say("Harbour", "idle", [
    user("please follow the new style"),
    {
      _tag: "Instructions",
      text: "The instructions for this conversation have changed.\n\n## Instructions: project Harbour\n\nKeep commits small.",
    },
    agent("Will do."),
  ]);

  await app.sees("Will do.");
  await app.sees("Instructions updated");
  expect(app.count("Keep commits small.")).toBe(0);

  await clickFound(
    "delivered instructions note",
    () => app.rowSaying("Instructions updated")?.querySelector<HTMLElement>("button, [role=button]") ?? undefined,
  );
  await app.sees("Keep commits small.");

  // Pending state is also reflected in the Context tab with an inspectable preview.
  pending = {
    text: "The instructions for this conversation have changed.\n\n## Instructions: project Harbour\n\nPrefer pure functions.",
    cleared: false,
  };
  notifyProjectChange();

  await clickFound(GLANCE, () =>
    allHere("button").find((button) => button.getAttribute("aria-label")?.startsWith(GLANCE) === true),
  );
  await clickFound("Context row in Glance", () =>
    allHere("[data-slot=glance][data-open] button").find((button) => button.textContent.includes("Context")),
  );

  await app.sees("Will apply on the next turn");
  await clickFound("pending instructions row in Context", () => app.buttonsSaying("Instructions updated").at(-1));
  await app.sees("Prefer pure functions.");

  // Once delivered/reverted, the pending row disappears from Context.
  pending = null;
  notifyProjectChange();
  await app.misses("Will apply on the next turn");
});

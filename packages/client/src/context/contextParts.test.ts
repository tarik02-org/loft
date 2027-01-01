import type { ContextPart } from "@loft/domain/ThreadContext";
import { expect, it } from "vite-plus/test";

import { PENDING_INSTRUCTIONS, aboutTokens, groupsOf, shareLabel } from "#/context/contextParts.ts";

const part = (more: Partial<ContextPart>): ContextPart => ({
  place: "instructions",
  id: "loft/basics",
  source: { kind: "loft", name: "Loft" },
  title: "How Loft works",
  size: 400,
  state: "here",
  problem: null,
  handover: null,
  toldAt: 0,
  ...more,
});

it("adds up what takes room, and only that", () => {
  const groups = groupsOf({
    parts: [
      part({}),
      part({ id: "a/b", problem: "slow", size: 0 }),
      part({ place: "tools", id: "loft", size: 800 }),
      part({ place: "tools", id: "far", size: 9000, state: "deferred", source: { kind: "server", name: "far" } }),
      part({ place: "beginning", id: "loft/record", size: 4000, state: "summedUp" }),
      part({ place: "summary", id: "summary", size: 40 }),
    ],
    conversation: [
      { kind: "person", count: 2, size: 80 },
      { kind: "image", count: 1, size: null },
    ],
    summedUp: 12,
    pendingInstructions: null,
  });
  expect(groups.map(({ name, tokens }) => [name, tokens])).toEqual([
    ["Instructions", 100],
    ["Tools", 200],
    ["Messages", 30],
  ]);
  const [, tools, conversation] = groups;
  expect(tools?.rows.map(({ title }) => title)).toEqual(["Loft", "MCP server far"]);
  expect(conversation?.rows.map(({ detail }) => detail)).toEqual([
    "Handed over",
    "Of 12 messages and answers",
    "2",
    "1",
  ]);
  expect(conversation?.rows.at(-1)?.tokens).toBeUndefined();
});

it("says that numbers are estimates, and of small shares that they are there", () => {
  expect(aboutTokens(1234)).toBe("~1.2K");
  expect([shareLabel(0, 100), shareLabel(1, 1000), shareLabel(50, 200), shareLabel(1, 0)]).toEqual([
    "0%",
    "<1%",
    "25%",
    "0%",
  ]);
});

it("adds an uncounted pending instructions row under Instructions when updated or cleared", () => {
  const updated = groupsOf({
    parts: [part({ size: 400 })],
    conversation: [],
    summedUp: 0,
    pendingInstructions: { text: "Follow new rules.", cleared: false },
  });
  expect(updated).toHaveLength(1);
  expect(updated[0]?.tokens).toBe(100);
  expect(updated[0]?.rows.at(-1)).toMatchObject({
    key: PENDING_INSTRUCTIONS,
    title: "Instructions updated",
    detail: "Will apply on the next turn",
    isCounted: false,
    pending: { text: "Follow new rules.", cleared: false },
  });

  const cleared = groupsOf({
    parts: [part({ size: 400 })],
    conversation: [],
    summedUp: 0,
    pendingInstructions: { text: "No custom instructions.", cleared: true },
  });
  expect(cleared[0]?.rows.at(-1)).toMatchObject({
    key: PENDING_INSTRUCTIONS,
    title: "Instructions cleared",
    detail: "Will apply on the next turn",
    isCounted: false,
    pending: { text: "No custom instructions.", cleared: true },
  });
});

import * as JsonText from "@loft/utils/JsonText";
import { expect, it } from "@effect/vitest";

import { limitsSaid } from "./limitsSaid.ts";

const [HOUR, WEEK] = [3_600_000, 604_800_000];
const model = (id: string, name: string) => ({ id, name, efforts: [] });
const MODELS = [
  model("gemini-4-neon", "Gemini 4 Neon"),
  model("claude-sonnet-5", "Claude Sonnet 5"),
  model("gpt-oss-240b", "GPT-OSS 240B"),
];
const printed = (...groups: ReadonlyArray<{ readonly name: string; readonly buckets?: ReadonlyArray<object> }>) =>
  JsonText.of({ status: "SUCCESS", command: { name: "usage", data: { groups } } });

it("has the windows of each group, for the models of that", () => {
  const said = printed(
    {
      name: "Gemini Models",
      buckets: [
        { id: "gemini-weekly", window: "weekly", remaining_fraction: 0.75, reset_time: "2026-12-16T12:16:58Z" },
        { id: "gemini-5h", window: "5h", remaining_fraction: 0.5, reset_time: "2026-12-16T01:24:32Z" },
      ],
    },
    {
      name: "Claude and GPT models",
      buckets: [{ id: "3p-weekly", window: "weekly", remaining_fraction: 0, reset_time: "2026-12-16T12:16:58Z" }],
    },
  );
  const until = Date.UTC(2026, 11, 16, 12, 16, 58);
  const gemini = { account: null, pool: "Gemini", models: ["gemini-4-neon"], isReached: false };
  expect(limitsSaid(said, MODELS)).toEqual([
    { ...gemini, window: WEEK, used: 0.25, until },
    { ...gemini, window: 5 * HOUR, used: 0.5, until: Date.UTC(2026, 11, 16, 1, 24, 32) },
    {
      account: null,
      pool: "Claude and GPT",
      models: ["claude-sonnet-5", "gpt-oss-240b"],
      window: WEEK,
      used: 1,
      until,
      isReached: true,
    },
  ]);
});

it("knows no end of a window that nobody has used, and not how much is used where that is not said", () => {
  const said = printed({
    name: "Gemini Models",
    buckets: [
      { id: "gemini-weekly", window: "weekly", remaining_fraction: 1, reset_time: "1970-01-01T00:00:00Z" },
      { id: "gemini-5h", window: "5h" },
    ],
  });
  expect(limitsSaid(said, MODELS)).toMatchObject([
    { window: WEEK, used: 0, until: null, isReached: false },
    { window: 5 * HOUR, used: null, until: null, isReached: false },
  ]);
});

it("leaves out what is turned off, what is for a part of a group, and what it does not know", () => {
  const said = printed(
    {
      name: "Gemini Models",
      buckets: [
        { id: "gemini-weekly", window: "weekly", remaining_fraction: 0.5 },
        { id: "gemini-argon-wtu-weekly", window: "weekly", remaining_fraction: 0.1 },
        { id: "gemini-monthly", window: "monthly", remaining_fraction: 0.1 },
        { id: "gemini-5h", window: "5h", disabled: true, remaining_fraction: 1 },
      ],
    },
    { name: "Pay as you go" },
  );
  expect(limitsSaid(said, MODELS)).toMatchObject([{ window: WEEK, used: 0.5 }]);
  expect(limitsSaid("Please sign in to view account usage", MODELS)).toBeUndefined();
  expect(limitsSaid("{}", MODELS)).toBeUndefined();
});

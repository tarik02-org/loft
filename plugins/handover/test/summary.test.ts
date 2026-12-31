import { EngineId } from "@loft/domain/Engine";
import { ModelId } from "@loft/domain/Model";
import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import type { Item } from "@loft/domain/Thread";
import type { HandoverRequest } from "@loft/plugin/server/Handover";
import { Models } from "@loft/plugin/server/Models";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { expect, it } from "@effect/vitest";

import { summary } from "../src/server/summary.ts";

const WINDOW = 200_000;
const MODEL = {
  id: ModelId.make("a/cheap"),
  name: "Cheap",
  facts: {
    window: WINDOW,
    longestInput: null,
    longestAnswer: null,
    efforts: null,
    takes: null,
    makes: null,
    price: null,
  },
};
const ModelsHere = Layer.mock(Models, {
  offered: () => Effect.succeed([]),
  // SAFETY: a summary asks no more than this of the model that it takes.
  small: () => Effect.succeed(MODEL as never),
});

/** A conversation of about three times what the model takes in. */
const requestOf = (words: string): HandoverRequest => ({
  threadId: ThreadId.make("00000000-0000-4000-9000-000000000001"),
  projectId: ProjectId.make("p"),
  title: "",
  target: { engine: EngineId.make("claude"), model: ModelId.make("a/big"), room: WINDOW },
  items: Array.from({ length: 400 }, (_, index): Item => ({
    position: index + 1,
    createdAt: 0,
    content: { _tag: "Assistant", text: words.repeat(400), thinking: "", toolCalls: [], error: null },
  })),
  sessions: [],
  recordOf: (items, { characters = Infinity } = {}) => {
    const text = items.map(({ content }) => (content._tag === "Assistant" ? content.text : "")).join("\n");
    return { text: text.slice(0, characters), isWhole: text.length <= characters };
  },
  prepared: { all: Effect.succeed([]), keep: () => Effect.void },
});

it.effect.each([
  ["Latin", "pears "],
  ["Cyrillic", "груші "],
] as const)("asks a model for no more than it takes in, and for as much as it can, in %s letters", ([_name, words]) =>
  Effect.gen(function* () {
    const takes = yield* summary(yield* Models).takes(requestOf(words), {});
    const input = takes?.asks?.[0]?.input ?? 0;
    expect(input).toBeLessThanOrEqual(WINDOW * 0.7 + 1);
    expect(input).toBeGreaterThan(WINDOW * 0.6);
  }).pipe(Effect.provide(ModelsHere)),
);

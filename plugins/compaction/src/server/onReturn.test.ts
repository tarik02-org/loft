import { ProjectId } from "@loft/domain/Project";
import { ModelId } from "@loft/domain/Model";
import { ThreadId } from "@loft/domain/Thread";
import type { Return } from "@loft/plugin/server/Returns";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import { describe, expect, it } from "@effect/vitest";

import { FROM, WHEN } from "../Compaction.ts";
import { onReturn } from "./onReturn.ts";

const THREAD: Return["thread"] = {
  id: ThreadId.make("00000000-0000-4000-8000-000000000001"),
  projectId: ProjectId.make("00000000-0000-4000-8000-000000000002"),
  title: "Tides",
  model: ModelId.make("made/up"),
  engine: null,
  effort: null,
  state: "idle",
  unread: false,
  parent: null,
  forkedFrom: null,
  startedBy: null,
  closedAt: null,
  createdAt: 0,
  updatedAt: 0,
};
const PRICE = { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5, tiers: [] };

const isSummedUp = (
  said: Readonly<Record<string, Schema.Json>>,
  { size = 200_000, price = PRICE }: Partial<Pick<Return, "size" | "price">> = {},
) => onReturn({ thread: THREAD, size, price, option: (name) => Effect.sync(() => said[name]) });

describe("summing up as somebody comes back", () => {
  it.effect("is done where it was to be done before the cache ends too, and not where it never is", () =>
    Effect.gen(function* () {
      const seen = yield* Effect.forEach(
        [{}, { [WHEN]: "before-the-end" }, { [WHEN]: "on-return" }, { [WHEN]: "never" }],
        (said) => isSummedUp(said),
      );
      expect(seen).toEqual([true, true, true, false]);
    }),
  );
  it.effect("is not done for a conversation that is shorter than what is said, or whose price nobody knows", () =>
    Effect.gen(function* () {
      expect(yield* isSummedUp({ [FROM]: 400_000 })).toBe(false);
      expect(yield* isSummedUp({ [FROM]: 400_000 }, { size: 400_000 })).toBe(true);
      expect(yield* isSummedUp({}, { price: null })).toBe(false);
    }),
  );
});

import { expect, it } from "@effect/vitest";
import { CallId } from "@loft/domain/CallId";
import * as Effect from "effect/Effect";

import { makeShownThread } from "./shown.ts";

it.effect("finds the query in a repository search, not its hidden arguments", () =>
  Effect.gen(function* () {
    const call = { callId: CallId.make("c"), name: "look", arguments: { for: "text", text: "tide", at: "home" } };
    const content = { _tag: "Assistant", toolCalls: [call], text: "", thinking: "", error: null } as const;
    const thread = yield* makeShownThread((after) => Effect.succeed(after === 0 ? [{ position: 1, content }] : []));
    expect(yield* thread.matches("tide")).toHaveLength(1);
    expect(yield* thread.matches("text")).toEqual([]);
    expect(yield* thread.matches("home")).toEqual([]);
  }),
);

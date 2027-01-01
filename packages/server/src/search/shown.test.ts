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

it.effect("indexes only shown arguments for search_threads and read_thread", () =>
  Effect.gen(function* () {
    const search = {
      callId: CallId.make("s"),
      name: "search_threads",
      arguments: { words: "lantern", who: "person" },
    };
    const read = {
      callId: CallId.make("r"),
      name: "read_thread",
      arguments: { thread: "loft:thread/secret-id-xyz", position: 7, around: 5 },
    };
    const content = { _tag: "Assistant", toolCalls: [search, read], text: "", thinking: "", error: null } as const;
    const thread = yield* makeShownThread((after) => Effect.succeed(after === 0 ? [{ position: 1, content }] : []));
    expect(yield* thread.matches("lantern")).toHaveLength(1);
    expect(yield* thread.matches("person")).toHaveLength(1);
    expect(yield* thread.matches("secret-id-xyz")).toEqual([]);
  }),
);

it.effect("counts only the message visible in a provider error", () =>
  Effect.gen(function* () {
    const error = '503: {"message":"Connection timeout","code":"internal_server_error"}';
    const content = { _tag: "Assistant", toolCalls: [], text: "", thinking: "", error } as const;
    const thread = yield* makeShownThread((after) => Effect.succeed(after === 0 ? [{ position: 1, content }] : []));
    expect(yield* thread.matches("connection timeout")).toHaveLength(1);
    expect(yield* thread.matches("internal_server_error")).toEqual([]);
  }),
);

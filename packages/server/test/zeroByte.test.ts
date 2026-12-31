// @module-tag database
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { Search } from "../src/search/Search.ts";
import { Threads } from "../src/threads/Threads.ts";
import { environment, quiet, say, start, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, reportsIn, resultOf } from "./support/plain.ts";

const found = (words: string, id: string) =>
  Effect.gen(function* () {
    const { threads } = yield* (yield* Search).find({ words });
    return threads.flatMap(({ threadId, hits }) => (threadId === id ? hits.map(({ who }) => who) : []));
  });

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("keeps a script with a zero byte in it, and finds it", () =>
    Effect.gen(function* () {
      const { id } = yield* thread();
      const items = yield* say(id, call("codemode", { code: 'console.log("bandicoot\0split".split("\0").length)' }));
      const seen = {
        printed: resultOf(items)?.text,
        last: items.at(-1)?.content._tag,
        found: yield* found("bandicoot", id),
      };
      expect(seen).toMatchObject({ printed: expect.stringContaining("2"), last: "Assistant" });
      expect(seen.found).toContain("tool");
    }),
  );

  it.effect("takes a message with a zero byte in it, and its answer", () =>
    Effect.gen(function* () {
      const { id } = yield* thread();
      const items = yield* say(id, "a potoroo\0 in a log");
      const seen = { tags: items.map(({ content }) => content._tag), found: new Set(yield* found("potoroo", id)) };
      expect(seen).toEqual({ tags: ["User", "Assistant"], found: new Set(["person", "agent"]) });
    }),
  );

  it.effect("brings the answer of a subagent back that has a zero byte in it", () =>
    Effect.gen(function* () {
      const { id } = yield* thread();
      yield* start(id, "& say quoll\0");
      const reports = reportsIn(yield* quiet(id, 1));
      expect(reports.map(({ state }) => state)).toEqual(["done"]);
      expect(reports[0]?.text).toContain("quoll");
    }),
  );

  it.effect("tells an agent that a command cannot have a zero byte in it, and goes on", () =>
    Effect.gen(function* () {
      const { id } = yield* thread([yield* environment((yield* zone).id)]);
      yield* say(id, call("bash", { command: "echo a\0b" }));
      const result = resultOf(yield* (yield* Threads).itemsAfter(id, 0));
      expect(result).toMatchObject({ isError: true, text: expect.stringContaining("zero byte") });
    }),
  );
});

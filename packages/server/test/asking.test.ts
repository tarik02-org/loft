// @module-tag database
import type { Chosen } from "@loft/domain/Profile";
import type { ThreadId } from "@loft/domain/Thread";
import { stays, waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Threads } from "../src/threads/Threads.ts";
import { Usages } from "../src/usage/Usages.ts";
import { say, settled } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { TITLE } from "./support/fakes/modelApis.ts";
import { provide } from "./support/kits/modelKit.ts";

const priceOf = (input: number) => ({ input, output: input, cacheRead: input, cacheWrite: input });
const window = 200_000;
const DEAR_AND_CHEAP = {
  "claude-dear": { window, price: priceOf(50) },
  "claude-cheap": { window, price: priceOf(1) },
};
const FIRST = "when is it high at the pier";

const begin = Effect.fnUntraced(function* (model: Chosen) {
  const threads = yield* Threads;
  const made = yield* threads.start("user", {
    place: { parentId: null, environmentIds: [] },
    model,
    effort: null,
    message: { text: FIRST, attachmentIds: [] },
  });
  yield* (yield* AgentRunner).wake(made.id);
  yield* settled(made.id, 0);
  return made;
});
const titleOf = (id: ThreadId) =>
  Effect.flatMap(Threads, (threads) => Effect.map(threads.get(id), ({ title }) => title));

// That a question reaches a model, comes back and is counted. Who is asked is in `sideModels.test.ts`, and
// which threads get a title in `plugins/titles`.
layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("gives a thread a better title by its first message alone, by a cheap model", () =>
    Effect.gen(function* () {
      const { apis, model } = yield* provide(DEAR_AND_CHEAP);
      const { id, title } = yield* begin(model("claude-dear"));
      expect(title).toBe(FIRST);
      yield* titleOf(id).pipe(waitUntil("a better title", (now) => now === TITLE));
      expect(apis.asked.map((one) => one.model).toSorted()).toEqual(["claude-cheap", "claude-dear"]);
      const { text = "" } = apis.asked.find((one) => one.model === "claude-cheap") ?? {};
      expect(text).toContain(FIRST);
      expect(text).not.toContain("The agent:");
      expect((yield* (yield* Usages).thread(id)).total.output).toBe(4);
      yield* say(id, "and at the other one");
      yield* titleOf(id).pipe(stays((now) => now === TITLE));
      expect(apis.asked).toHaveLength(3);
      // What is found while a person gives it another one comes too late.
      const { retitle, update } = yield* Threads;
      yield* update(id, { title: "Mine" });
      yield* retitle(id, { was: TITLE, is: FIRST });
      expect(yield* titleOf(id)).toBe("Mine");
    }),
  );
});

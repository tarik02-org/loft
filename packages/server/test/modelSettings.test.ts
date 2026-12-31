// @module-tag database
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Threads } from "../src/threads/Threads.ts";
import { Usages } from "../src/usage/Usages.ts";
import { say, settled } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { profile, provide, startWith } from "./support/kits/modelKit.ts";

const PRICE = { input: 10, output: 100, cacheRead: 1, cacheWrite: 12 };

/** About a thousand tokens for the stand-in, and for Pi. */
const LONG = "word ".repeat(800);
// What a thread makes of what its engine tells. How Pi asks a model is in `plugins/pi/test/providers.test.ts`.
layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("goes on after a run that failed without a message, and is told why it is asked", () =>
    Effect.gen(function* () {
      const { apis, model } = yield* provide({ "claude-y": {} });
      const { id } = yield* profile({ model: model("claude-y"), maxSteps: 2 });
      const { items: before, id: threadId } = yield* startWith({ profile: id }, "LOOP");
      const asked = apis.asked.length;
      yield* (yield* AgentRunner).goOn(threadId);
      const after = yield* settled(threadId, before.at(-1)?.position ?? 0);
      const seen = { more: apis.asked.length - asked, last: JSON.stringify(apis.asked.at(-1)?.body), after };
      // As many rounds again as the profile allows.
      expect(seen.more).toBe(2);
      expect(seen.last).toContain("An error cut off what you were doing");
      expect(seen.last).toContain("Go on with what you were doing");
      expect(seen.after.map(({ content }) => content._tag)).not.toContain("User");
    }),
  );

  it.effect(
    "sums up when it is asked to, counts what that took, and does not know the size until the next answer",
    () =>
      Effect.gen(function* () {
        const { model } = yield* provide({ "claude-w": { window: 200_000, price: PRICE } });
        const { id: chosen } = yield* profile({ model: model("claude-w"), options: { keepRecentTokens: 100 } });
        const { id } = yield* startWith({ profile: chosen });
        const usages = yield* Usages;
        const { compact } = yield* AgentRunner;
        const early = yield* usages.thread(id);
        // A short one stays as it is.
        const { id: short } = yield* startWith(model("claude-w"));
        const isShortDone = yield* compact(short);
        yield* say(id, LONG);
        yield* say(id, LONG);
        yield* say(id, "and now");
        const before = yield* usages.thread(id);
        const isDone = yield* compact(id);
        const after = yield* usages.thread(id);
        yield* say(id, "go on");
        const next = yield* usages.thread(id);
        const items = yield* (yield* Threads).itemsAfter(id, 0);
        const seen = {
          early,
          isShortDone,
          before,
          isDone,
          after,
          next,
          summary: items.find(({ content }) => content._tag === "Compaction"),
        };
        expect(seen.early).toMatchObject({ window: 200_000, compactsAt: 160_000, canCompact: true });
        expect([seen.isShortDone, seen.isDone]).toEqual([false, true]);
        expect(seen.summary?.content).toMatchObject({ summary: expect.stringContaining("this is the summary") });
        expect(seen.before.context).toBeGreaterThan(2000);
        expect(seen.after.context).toBeNull();
        expect(seen.next.context).toBeGreaterThan(0);
        expect(seen.next.context).toBeLessThan(seen.before.context ?? 0);
        // The summary cost something too, though no answer has it.
        expect(seen.after.total.input).toBeGreaterThan(seen.before.total.input);
        expect(seen.after.total.cost).toBeGreaterThan(seen.before.total.cost ?? 0);
      }),
  );
});

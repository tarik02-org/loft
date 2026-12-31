// @module-tag database
import { CallId } from "@loft/domain/CallId";
import type { Settings } from "@loft/domain/Settings";
import type { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { Threads } from "../src/threads/Threads.ts";
import { Usages } from "../src/usage/Usages.ts";
import { PI, profile, provide, startWith } from "./support/kits/modelKit.ts";
import { say, thread } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { configure } from "./support/saidSettings.ts";
import { projectIn } from "./support/threads.ts";

// What `docs/internals/models.md` says of how a model works: a conversation is summed up at 80 % of the context that is
// used.

const THINKS = {
  protocol: "openai-responses",
  window: 1_000_000,
  efforts: ["off", "low", "medium", "high"],
} as const;

const saying = (settings: Settings) => ({ settings });

const placeWith = Effect.fnUntraced(function* (settings: Settings = {}) {
  const { apis, model } = yield* provide({ thinks: THINKS, plain: { window: 1_000_000 } });
  const { id: projectId } = yield* projectIn(null, { settings });
  const { thread: usageOf } = yield* Usages;
  return {
    apis,
    projectId,
    thinks: model("thinks"),
    plain: model("plain"),
    configure: (wanted: Settings) => configure(projectId, saying(wanted)),
    /** How hard the model was last asked to think, and from how many tokens on the thread is summed up. */
    works: (id: ThreadId) =>
      Effect.map(usageOf(id), ({ compactsAt }) => ({ asked: apis.asked.at(-1)?.body["reasoning"], compactsAt })),
  };
});
const thinking = (effort: string, compactsAt: number) => ({
  asked: expect.objectContaining({ effort }),
  compactsAt,
});

// That it reaches the model, and what threads take along. All else is in `workingWith.test.ts`.
layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("carries a profile's Fast price through a gateway, then changes speed in the same session", () =>
    Effect.gen(function* () {
      const { apis, model } = yield* provide({
        "gpt-6-astra": { protocol: "openai-responses" },
        "gpt-5.4-nano": { protocol: "openai-responses" },
      });
      const fast = yield* profile({ model: model("gpt-6-astra"), speed: "fast" });
      const { id } = yield* startWith({ profile: fast.id });
      const tier = () => apis.asked.at(-1)?.body["service_tier"];
      expect(tier()).toBe("priority");
      const { total } = yield* (yield* Usages).thread(id);
      expect(total.cost).toBeCloseTo((total.input * 20 + total.output * 100) / 1_000_000, 8);
      const threads = yield* Threads;
      yield* threads.update(id, { speed: "ultrafast" });
      yield* say(id, "quickly");
      expect(tier()).toBe("ultrafast");
      const current = yield* threads.get(id);
      const changed = yield* threads.update(id, { model: current.model, engine: PI, effort: "high" });
      expect(changed.speed).toBe("ultrafast");
      yield* threads.update(id, { speed: "normal" });
      yield* say(id, "as before");
      expect(tier()).toBeUndefined();
      yield* threads.update(id, { model: model("gpt-5.4-nano"), speed: "fast" });
      yield* say(id, "another model");
      expect(tier()).toBeUndefined();
    }),
  );
  it.effect("works as settings say now, and keeps only what a person chose for the thread", () =>
    Effect.gen(function* () {
      const threads = yield* Threads;
      const place = yield* placeWith({ modelSettings: { "*": { effort: "low", context: 200_000 } } });
      const { id } = yield* startWith(place.thinks, "hello", { projectId: place.projectId });
      const usual = yield* place.works(id);
      yield* place.configure({ modelSettings: { "*": { effort: "high", context: 400_000 } } });
      yield* say(id, "more");
      const changed = yield* place.works(id);
      yield* threads.update(id, { effort: "medium", context: 500_000 });
      yield* say(id, "by hand");
      const byHand = yield* place.works(id);
      yield* place.configure({ modelSettings: { "*": { effort: "low", context: 200_000 } } });
      yield* say(id, "still");
      const kept = yield* place.works(id);
      yield* threads.update(id, { effort: null, context: null });
      yield* say(id, "as usual again");
      const seen = { usual, changed, byHand, kept, back: yield* place.works(id) };
      expect(seen).toEqual({
        usual: thinking("low", 160_000),
        changed: thinking("high", 320_000),
        byHand: thinking("medium", 400_000),
        kept: thinking("medium", 400_000),
        back: thinking("low", 160_000),
      });
    }),
  );

  it.effect("has subagents work as settings say of their model, and as their parent does with the same one", () =>
    Effect.gen(function* () {
      const threads = yield* Threads;
      const place = yield* placeWith({ modelSettings: { "*": { context: 200_000 } } });
      const { id: demo } = yield* thread([], place.projectId);
      const other = yield* threads.createChild({
        parentId: demo,
        callId: CallId.make("other"),
        title: "t",
        task: "t",
        work: { model: place.thinks },
      });
      const { id: parentId } = yield* startWith(place.thinks, "hello", { projectId: place.projectId });
      yield* threads.update(parentId, { context: 500_000 });
      const same = yield* threads.createChild({
        parentId,
        callId: CallId.make("same"),
        title: "t",
        task: "t",
      });
      const seen = [(yield* place.works(other.id)).compactsAt, (yield* place.works(same.id)).compactsAt];
      expect(seen).toEqual([160_000, 400_000]);
    }),
  );

  it.effect("takes the context that was chosen along to a fork, and leaves it for a profile", () =>
    Effect.gen(function* () {
      const threads = yield* Threads;
      const place = yield* placeWith();
      const { id, items } = yield* startWith(place.thinks, "hello", { projectId: place.projectId });
      yield* threads.update(id, { context: 500_000 });
      const fork = yield* threads.fork(id, items.at(-1)?.position ?? 0);
      const { id: chosen } = yield* profile({ model: place.thinks });
      yield* threads.update(id, { model: { profile: chosen }, effort: null });
      const seen = [(yield* place.works(fork.id)).compactsAt, (yield* place.works(id)).compactsAt];
      expect(seen).toEqual([400_000, 800_000]);
    }),
  );
});

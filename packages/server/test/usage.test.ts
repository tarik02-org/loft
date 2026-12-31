// @module-tag database
import type { ThreadId } from "@loft/domain/Thread";
import { PluginId } from "@loft/domain/Plugin";
import { waitUntil } from "@loft/domain/testing/waiting";
import { spentOf } from "@loft/domain/Usage";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { History } from "../src/history/History.ts";
import { Threads } from "../src/threads/Threads.ts";
import { Usages } from "../src/usage/Usages.ts";
import { Plugins } from "../src/plugins/Plugins.ts";
import { Projects } from "../src/projects/Projects.ts";
import { say, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { spentAt, WITH_USAGE } from "./support/kits/usageKit.ts";
import { provide, startWith } from "./support/kits/modelKit.ts";
import { projectIn } from "./support/threads.ts";

/** A dollar for each token in, and ten for each out. */
const PRICE = { input: 1_000_000, output: 10_000_000, cacheRead: 0, cacheWrite: 0 };

const USAGE = PluginId.make("usage");
const turnUsage = (isOn: boolean) => Effect.flatMap(Plugins, (plugins) => Effect.orDie(plugins.turn(USAGE, isOn)));

const project = Effect.gen(function* () {
  const { id: zoneId, name } = yield* zone;
  return yield* projectIn(zoneId, { name });
});

/** What each turn of a thread took, as the app is told of it. */
const turnsOf = Effect.fnUntraced(function* (id: ThreadId) {
  const history = yield* History;
  const { turns } = yield* history.turns(yield* history.branch(id), { size: { turns: 9, items: 99 } });
  return turns.map(({ usage, isShared }) => Object.assign({ isShared }, spentOf(usage)));
});

// What was used is in the turns that an engine tells of, and a plugin adds that up while they are written. How it does is in
// `plugins/usage/test/sumsLive.test.ts`.
layer(LoftTest({ plugins: WITH_USAGE }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("counts tokens and their price for each turn, and says of no unknown price that it is nothing", () =>
    Effect.gen(function* () {
      const { model } = yield* provide({ "claude-paid": { price: PRICE }, "claude-unknown": {} });
      const usages = yield* Usages;
      const { id } = yield* startWith(model("claude-paid"));
      yield* say(id, "more");
      const paid = { ...(yield* usages.thread(id)), turns: yield* turnsOf(id) };
      yield* (yield* Threads).update(id, { model: model("claude-unknown") });
      yield* say(id, "and more");
      const seen = { paid, mixed: { ...(yield* usages.thread(id)), turns: yield* turnsOf(id) } };
      expect(seen.paid.turns).toHaveLength(2);
      for (const turn of seen.paid.turns) {
        expect(turn.output).toBe(2);
        expect(turn.cost).toBeCloseTo(turn.input + 20);
        expect(turn.unpriced).toBe(0);
      }
      expect(seen.paid.total.cost).toBeCloseTo(seen.paid.turns.reduce((sum, { cost }) => sum + (cost ?? 0), 0));
      const last = seen.mixed.turns.at(-1);
      expect(last).toMatchObject({ cost: null });
      expect(last?.unpriced).toBeGreaterThan(0);
      // What is known stays, with how much it leaves out.
      expect(seen.mixed.total).toMatchObject({ cost: seen.paid.total.cost, unpriced: last?.unpriced });
      // Nobody has said how large it is.
      expect(seen.mixed).toMatchObject({ window: null, compactsAt: null });
    }),
  );

  it.effect("counts what a fork shares once, for the thread that it is from", () =>
    Effect.gen(function* () {
      const { model, name } = yield* provide({ "claude-shared": { price: PRICE } });
      const usages = yield* Usages;
      const { id, items } = yield* startWith(model("claude-shared"));
      const fork = yield* (yield* Threads).fork(id, items.at(-1)?.position ?? 0);
      const begun = { ...(yield* usages.thread(fork.id)), turns: yield* turnsOf(fork.id) };
      yield* say(fork.id, "on another way");
      const days = yield* spentAt(name);
      const after = { ...(yield* usages.thread(fork.id)), turns: yield* turnsOf(fork.id) };
      const seen = { first: yield* usages.thread(id), begun, fork: after, days };
      expect(seen.begun.turns).toMatchObject([{ isShared: true }]);
      expect(seen.begun.total).toMatchObject({ input: 0, cost: null });
      expect(seen.begun.context).toBe(seen.first.context);
      expect(seen.fork.turns).toMatchObject([{ isShared: true }, { isShared: false }]);
      const [own] = seen.fork.turns.slice(1);
      expect(seen.fork.total.cost).toBeCloseTo(own?.cost ?? 0);
      expect(seen.days).toHaveLength(1);
      expect(seen.days[0]?.cost).toBeCloseTo((seen.first.total.cost ?? 0) + (seen.fork.total.cost ?? 0));
    }),
  );

  it.effect("has what was spent while it was off, and hands on what a deleted project has cost", () =>
    Effect.gen(function* () {
      const { model, name } = yield* provide({ "claude-meanwhile": { price: PRICE } });
      const usages = yield* Usages;
      const { id: parentId } = yield* project;
      const place = { parentId, environmentIds: [] };
      const [one, gone] = [
        yield* startWith(model("claude-meanwhile"), "stays", place),
        yield* startWith(model("claude-meanwhile"), "goes", place),
      ];
      const costOf = (id: ThreadId) => Effect.map(usages.thread(id), ({ total }) => total.cost ?? 0);
      const before = yield* costOf(one.id);
      yield* turnUsage(false);
      yield* say(one.id, "nobody counts this");
      yield* turnUsage(true);
      const [stays, goes] = [yield* costOf(one.id), yield* costOf(gone.id)];
      const days = Effect.map(spentAt(name), (all) =>
        Object.fromEntries(all.map(({ projectId, cost }) => [projectId, cost ?? 0])),
      );
      const caught = yield* days.pipe(
        waitUntil("what was missed", (all) => Math.abs((all[one.projectId] ?? 0) - stays) < 0.01),
      );
      yield* (yield* Projects).remove([gone.projectId]);
      const after = yield* days;
      expect(stays).toBeGreaterThan(before);
      expect(caught[gone.projectId]).toBeCloseTo(goes);
      expect(after[gone.projectId]).toBeUndefined();
      expect(after[parentId]).toBeCloseTo(goes);
      expect(after[one.projectId]).toBeCloseTo(stays);
    }),
  );
});

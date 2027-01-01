// @module-tag database
import { CallId } from "@loft/domain/CallId";
import type { LevelId } from "@loft/domain/LevelId";
import type { ProjectId } from "@loft/domain/Project";
import type { Request } from "@loft/domain/Request";
import type * as Thread from "@loft/domain/Thread";
import { Approvers } from "@loft/plugin/server/Approvers";
import type { Approval, ToApprove } from "@loft/plugin/server/Approvers";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import { waitUntil } from "@loft/domain/testing/waiting";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { Requests } from "../src/access/Requests.ts";
import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Catalog } from "../src/catalog/Catalog.ts";
import { History } from "../src/history/History.ts";
import { Ceilings } from "../src/threads/Ceilings.ts";
import { ThreadEvents } from "../src/threads/ThreadEvents.ts";
import { Threads } from "../src/threads/Threads.ts";
import { askedBy, say, settled, start, thread, unasked } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { BOIL, kettlePlugin } from "./support/kits/kettle.ts";
import { reaching, tellAs, write } from "./support/kits/outsideAccess.ts";
import { call, resultOf } from "./support/plain.ts";
import { childrenOf, itemsOf, linkTo, startedBy } from "./support/threads.ts";

// What becomes of the level that a person has chosen for a thread by hand, as the agents of others write there. Which
// level holds a call is in `ceilingsOver.test.ts`.

let next: Approval = { _tag: "Ask" };
const seen: Array<ToApprove> = [];
const judge = ServerPlugin.make({
  id: "judge",
  name: "Judge",
  description: "",
  layer: Approvers.add({
    title: "The judge",
    decide: (one) =>
      Effect.sync(() => {
        seen.push(one);
        return next;
      }),
  }),
});

/** Standard asks about it, and Full access does not. */
const RISKY = BOIL;

const lastOf = (id: Thread.ThreadId) => Effect.map(itemsOf(id), (items) => items.at(-1)?.position ?? 0);
/** Waits until something more is in it, and answers with what is asked there. */
const askedAfter = Effect.fnUntraced(function* (id: Thread.ThreadId, position: number) {
  yield* lastOf(id).pipe(waitUntil(`something in thread ${id} after ${position}`, (last) => last > position));
  return yield* Effect.fromNullishOr((yield* askedBy(id))[0]);
});
const choose = Effect.fnUntraced(function* (id: Thread.ThreadId, level: LevelId | null, by?: "person") {
  yield* (yield* Threads).update(id, { level }, by);
});

const enforceFull = Effect.fnUntraced(function* (projectId: ProjectId) {
  return yield* (yield* Catalog).createPreset({
    name: `Full access for ${projectId}`,
    mode: "enforced",
    priority: 1,
    holds: [{ _tag: "Project", projectId }],
    settings: { level: "full" },
  });
});

const levelsOver = Effect.fnUntraced(function* (threadId: Thread.ThreadId) {
  return (yield* (yield* Ceilings).levels({ threadId })).map(({ name }) => name);
});
const answer = Effect.fnUntraced(function* (request: Request | undefined, _tag: "Approved" | "Declined") {
  const { id } = yield* Effect.fromNullishOr(request);
  yield* (yield* Requests).answer(id, { _tag });
});
const lastTurn = Effect.fnUntraced(function* (id: Thread.ThreadId) {
  const history = yield* History;
  return (yield* history.turns(yield* history.branch(id), { size: { turns: 1, items: 10 } })).turns.at(-1);
});
/** Two threads: the first on Standard, and the other on Full access as the person has chosen it by hand. */
const harbour = Effect.gen(function* () {
  const [from, to] = [yield* thread(), yield* thread()];
  yield* choose(to.id, "full", "person");
  return { from, to };
});
const telling = (to: Thread.ThreadId, message: string, more: Readonly<Record<string, boolean>> = {}) =>
  call("tell_thread", { thread: linkTo(to), message, wait: false, ...more });
/** Has the agent of one thread write to the other, and answers with what it was told. */
const tells = Effect.fnUntraced(function* (from: Thread.ThreadId, ...of: Parameters<typeof telling>) {
  return resultOf(yield* say(from, telling(...of)));
});

layer(LoftTest({ plugins: [judge, kettlePlugin] }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("sends nothing that would lower a level chosen by hand, and says what there is instead", () =>
    Effect.gen(function* () {
      const { from, to } = yield* harbour;
      const before = yield* lastOf(to.id);
      const told = yield* tells(from.id, to.id, RISKY);
      expect(told).toMatchObject({
        isError: true,
        text: expect.stringMatching(/Full access.*Standard.*force: true.*keep_level: true/s),
      });
      expect(yield* lastOf(to.id)).toBe(before);
      expect(yield* levelsOver(to.id)).toEqual(["Full access"]);
      expect(yield* (yield* Requests).ofThread(from.id)).toEqual([]);
      expect(yield* tells(from.id, to.id, "hi", { force: true, keep_level: true })).toMatchObject({ isError: true });
    }),
  );

  it.effect("goes no further than whoever wrote with force, until the person chooses again", () =>
    Effect.gen(function* () {
      const { from, to } = yield* harbour;
      const position = yield* lastOf(to.id);
      expect(yield* tells(from.id, to.id, RISKY, { force: true })).toMatchObject({ isError: false });
      const [request] = yield* askedBy(to.id);
      expect(request?.ask).toMatchObject({ asked: { because: [{ threadId: from.id, level: "Standard" }] } });
      const [holder] = (yield* lastTurn(to.id))?.heldBy ?? [];
      expect(holder).toMatchObject({ threadId: from.id, level: "work", isLifted: false });
      yield* choose(to.id, "full", "person");
      expect(resultOf(yield* settled(to.id, position))).toMatchObject({ isError: false });
      expect((yield* lastTurn(to.id))?.heldBy).toBeUndefined();
      // Without a choice of theirs, whoever wrote counts again.
      yield* choose(to.id, "full");
      expect(yield* levelsOver(to.id)).toEqual(["Full access", "Standard"]);
    }),
  );

  it.effect("keeps the sender's limit and the earlier choice when a preset enforces the level", () =>
    Effect.gen(function* () {
      const threads = yield* Threads;
      const from = yield* thread();
      const to = yield* thread();
      yield* choose(from.id, "ask");
      const before = yield* threads.update(to.id, { level: "colleague" }, "person");
      const preset = yield* enforceFull(to.projectId);

      const position = yield* lastOf(to.id);
      yield* start(from.id, telling(to.id, "hello", { force: true }));
      yield* answer((yield* askedBy(from.id))[0], "Approved");
      yield* settled(to.id, position);
      expect(yield* levelsOver(to.id)).toEqual(["Full access", "Ask first"]);

      yield* choose(to.id, "read", "person");
      expect(yield* levelsOver(to.id)).toEqual(["Full access", "Ask first"]);

      yield* choose(to.id, null, "person");
      yield* (yield* Catalog).removePreset(preset.id);
      expect(yield* threads.get(to.id)).toMatchObject({ level: "colleague", levelChosenAt: before.levelChosenAt });
    }),
  );

  it.effect("does not count a draft's level as a choice when a preset enforces the new thread's level", () =>
    Effect.gen(function* () {
      const { projectId, model } = yield* unasked();
      yield* enforceFull(projectId);
      const begun = yield* (yield* Threads).start("user", {
        place: { projectId },
        model,
        effort: null,
        level: "read",
        message: { text: "hello", attachmentIds: [] },
      });

      expect(begun.levelChosenAt).toBeUndefined();
      expect(begun.level).toBeUndefined();
    }),
  );

  it.effect("does not leave a hidden level on a subagent when a preset enforces it", () =>
    Effect.gen(function* () {
      const from = yield* thread();
      const preset = yield* enforceFull(from.projectId);
      yield* say(from.id, call("delegate", { title: "Pier", task: "hello", level: "Read only" }));
      yield* (yield* Catalog).removePreset(preset.id);

      expect((yield* childrenOf(from.id)).map(({ level }) => level)).toEqual([undefined]);
    }),
  );

  it.effect("goes on with what it has asked once that level is taken off the turn", () =>
    Effect.gen(function* () {
      const { from, to } = yield* harbour;
      const position = yield* lastOf(to.id);
      yield* tells(from.id, to.id, RISKY, { force: true });
      yield* askedBy(to.id);
      const [holder] = (yield* lastTurn(to.id))?.heldBy ?? [];
      const { id } = yield* Effect.fromNullishOr(holder);
      yield* (yield* Threads).lift(to.id, id, true);
      expect((yield* lastTurn(to.id))?.heldBy).toMatchObject([{ id, isLifted: true }]);
      expect(resultOf(yield* settled(to.id, position))).toMatchObject({ isError: false });
    }),
  );

  it.effect("keeps the level of the other thread only once the person has allowed that very message", () =>
    Effect.gen(function* () {
      const { from, to } = yield* harbour;
      const position = yield* lastOf(to.id);
      const requests = yield* Requests;
      yield* start(from.id, telling(to.id, RISKY, { keep_level: true }));
      const [refused] = yield* askedBy(from.id);
      expect(refused?.ask).toMatchObject({
        action: { kind: "thread.tell" },
        doubt: expect.stringMatching(/Full access.*Standard/),
        asked: { steps: [] },
      });
      yield* answer(refused, "Declined");
      yield* (yield* Threads).get(from.id).pipe(waitUntil("whoever asked to rest", ({ state }) => state !== "running"));
      expect(yield* lastOf(to.id)).toBe(position);

      yield* start(from.id, telling(to.id, RISKY, { keep_level: true }));
      yield* answer((yield* askedBy(from.id))[0], "Approved");
      expect(resultOf(yield* settled(to.id, position))).toMatchObject({ isError: false });
      expect(yield* levelsOver(to.id)).toEqual(["Full access"]);
      expect(yield* requests.ofThread(to.id)).toEqual([]);
    }),
  );

  it.effect("lets an approver allow that in the person's place, who hears how much further it goes", () =>
    Effect.gen(function* () {
      const { from, to } = yield* harbour;
      const position = yield* lastOf(to.id);
      seen.length = 0;
      next = { _tag: "Allow", by: 0, reason: "you asked for it" };
      expect(yield* tells(from.id, to.id, RISKY, { keep_level: true })).toMatchObject({ isError: false });
      next = { _tag: "Ask" };
      expect(seen[0]).toMatchObject({ action: { kind: "thread.tell" }, doubt: expect.stringContaining("Full access") });
      expect(resultOf(yield* settled(to.id, position))).toMatchObject({ isError: false });
    }),
  );

  it.effect("holds others to their limit in a thread with such a level, whatever the agent between asks for", () =>
    Effect.gen(function* () {
      const { from, to } = yield* harbour;
      const who = yield* reaching([from, to], "full");
      for (const more of [{}, { force: true }, { keep_level: true }]) {
        const position = yield* lastOf(to.id);
        yield* write(who, from.id, telling(to.id, RISKY, more));
        const request = yield* askedAfter(to.id, position);
        expect(request.programs).toEqual([who.name]);
        expect(yield* levelsOver(to.id)).toEqual(["Full access", "Standard"]);
        yield* answer(request, "Declined");
        yield* settled(to.id, position);
        // The person's own word is free of it.
        expect(resultOf(yield* say(to.id, "hello"))).toBeUndefined();
        yield* say(from.id, "hello");
      }
    }),
  );

  it.effect("takes no level off a message that was allowed, if others got a hand in it meanwhile", () =>
    Effect.gen(function* () {
      const { from, to } = yield* harbour;
      yield* tellAs(yield* reaching([from, to], "full"), from.id, "hello");
      const position = yield* lastOf(to.id);
      const by = { threadId: from.id, callId: CallId.make("allowed before"), isAwaited: false };
      yield* (yield* Threads).tell(to.id, { by, text: "hello", keepsLevel: true });
      yield* (yield* AgentRunner).wake(to.id);
      yield* (yield* ThreadEvents).publish({ _tag: "Wakes" });
      yield* settled(to.id, position);
      expect(yield* levelsOver(to.id)).toEqual(["Full access", "Standard"]);
    }),
  );

  it.effect("holds what others have reported to the level of the project, also through an agent", () =>
    Effect.gen(function* () {
      const { from, to } = yield* harbour;
      const position = yield* lastOf(to.id);
      yield* (yield* Threads).enqueue(from.id, {
        source: "report",
        text: telling(to.id, RISKY, { keep_level: true }),
        via: { name: "#quay" },
        before: [],
        at: 1,
      });
      yield* (yield* AgentRunner).wake(from.id);
      yield* (yield* ThreadEvents).publish({ _tag: "Wakes" });
      const request = yield* askedAfter(to.id, position);
      expect(request.programs).toBeUndefined();
      expect(yield* levelsOver(to.id)).toEqual(["Full access", "Standard"]);
      yield* answer(request, "Declined");
    }),
  );

  it.effect("takes a level for the person's own only where they have said it themselves", () =>
    Effect.gen(function* () {
      const threads = yield* Threads;
      const { from, to } = yield* harbour;
      expect((yield* threads.get(to.id)).levelChosenAt).toEqual(expect.any(Number));
      // By a program that may change threads, or as the person goes back to what settings say.
      yield* choose(to.id, "full");
      expect((yield* threads.get(to.id)).levelChosenAt).toBeUndefined();
      yield* choose(to.id, "full", "person");
      yield* choose(to.id, null, "person");
      expect(yield* threads.get(to.id)).not.toHaveProperty("levelChosenAt");
      // By an agent, for what it starts.
      yield* choose(from.id, "full", "person");
      for (const [tool, title] of [
        ["start_thread", "title"],
        ["start_project", "name"],
        ["delegate", "title"],
      ] as const) {
        yield* say(from.id, call(tool, { [title]: tool, task: "hello", level: "Full access" }));
      }
      const begun = [...(yield* startedBy(from.id)), ...(yield* childrenOf(from.id))];
      expect(begun.map(({ level, levelChosenAt }) => [level, levelChosenAt])).toEqual([
        ["full", undefined],
        ["full", undefined],
        ["full", undefined],
      ]);
      // A fork is the person's, with what they chose.
      const fork = yield* threads.fork(from.id, undefined);
      expect(fork.levelChosenAt).toBe((yield* threads.get(from.id)).levelChosenAt);
    }),
  );

  it.effect("limits a thread that an agent has started until the person chooses for it", () =>
    Effect.gen(function* () {
      const from = yield* thread();
      yield* say(from.id, call("start_thread", { title: "Pier", task: "hello", wait: false }));
      const [begun] = yield* startedBy(from.id);
      const { id } = yield* Effect.fromNullishOr(begun);
      yield* settled(id, 0);
      yield* choose(id, "full");
      const position = yield* lastOf(id);
      yield* tells(from.id, id, RISKY);
      yield* askedAfter(id, position);
      yield* choose(id, "full", "person");
      expect(resultOf(yield* settled(id, position))).toMatchObject({ isError: false });
    }),
  );

  it.effect(
    "begins things with its own level once that is the person's, and hears of others without being lowered",
    () =>
      Effect.gen(function* () {
        const threads = yield* Threads;
        const from = yield* thread();
        const to = yield* thread();
        yield* choose(to.id, "full");
        const other = yield* thread();
        yield* choose(other.id, "full");
        // Whoever wrote to it limits what it writes to others as well.
        yield* tells(from.id, to.id, telling(other.id, "hello"));
        yield* settled(other.id, 2);
        expect(yield* levelsOver(other.id)).toEqual(["Full access", "Standard"]);
        yield* choose(to.id, "full", "person");
        yield* say(other.id, "hello");
        yield* tells(from.id, to.id, "hello", { force: true });
        yield* settled(to.id, 0);
        yield* choose(to.id, "full", "person");
        const at = yield* lastOf(other.id);
        yield* threads.enqueue(to.id, { source: "automation", text: telling(other.id, "hello"), ceiling: null });
        yield* (yield* AgentRunner).wake(to.id);
        yield* settled(other.id, at);
        expect(yield* levelsOver(other.id)).toEqual(["Full access"]);
      }),
  );
});

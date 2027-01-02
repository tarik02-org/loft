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
import { Projects } from "../src/projects/Projects.ts";
import { Ceilings } from "../src/threads/Ceilings.ts";
import { ThreadEvents } from "../src/threads/ThreadEvents.ts";
import { Threads } from "../src/threads/Threads.ts";
import { askedBy, quiet, say, settled, start, thread, unasked } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { BOIL, kettlePlugin } from "./support/kits/kettle.ts";
import { reaching, tellAs, write } from "./support/kits/outsideAccess.ts";
import { approved } from "./support/longer.ts";
import { call, resultOf } from "./support/plain.ts";
import { ofOwn, projectSays } from "./support/policies.ts";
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
/** Two threads: the first on Standard, and the other on Full access as the person has chosen it by hand. */
const harbour = Effect.gen(function* () {
  const from = yield* thread();
  const to = yield* thread([], from.projectId);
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
  it.effect("delivers the message whose escalation permission is remembered", () =>
    Effect.gen(function* () {
      const { from, to } = yield* harbour;
      const position = yield* lastOf(from.id);
      yield* start(from.id, telling(to.id, "remember"));
      const request = yield* Effect.fromNullishOr((yield* askedBy(from.id))[0]);
      yield* (yield* Requests).answer(request.id, yield* approved(request));
      expect(resultOf(yield* settled(from.id, position))?.isError).toBe(false);
    }),
  );

  it.effect("reports to the thread that started it unasked, and asks for anything beyond a message", () =>
    Effect.gen(function* () {
      const to = yield* thread();
      yield* choose(to.id, "full", "person");
      yield* say(to.id, call("start_project", { name: "Pier", task: "hello", level: "Standard", wait: false }));
      const from = yield* Effect.fromNullishOr((yield* startedBy(to.id))[0]);
      yield* quiet(from.id, 0);
      for (const more of [{}, { wake: false }]) {
        expect(yield* tells(from.id, to.id, "News on Wine", more)).toMatchObject({ isError: false });
      }
      expect(yield* (yield* Requests).ofThread(from.id)).toEqual([]);
      const told = (yield* itemsOf(to.id)).flatMap(({ content }) => (content._tag === "User" ? [content] : []));
      expect(told).toContainEqual(
        expect.objectContaining({ text: "News on Wine", by: expect.objectContaining({ threadId: from.id }) }),
      );
      yield* quiet(to.id, 0);
      expect(yield* levelsOver(to.id)).toEqual(["Full access"]);

      yield* start(from.id, call("tell_thread", { thread: linkTo(to.id), continue: true }));
      const [onward] = yield* askedBy(from.id);
      expect(onward?.ask).toMatchObject({ action: { kind: "thread.escalate" } });
      yield* answer(onward, "Declined");
      yield* quiet(from.id, 0);

      const beside = yield* thread([], to.projectId);
      yield* choose(beside.id, "full", "person");
      yield* start(from.id, telling(beside.id, "News on Wine"));
      const [sideways] = yield* askedBy(from.id);
      expect(sideways?.ask).toMatchObject({ action: { kind: "thread.escalate" } });
      yield* answer(sideways, "Declined");
      yield* quiet(from.id, 0);

      yield* projectSays(from.projectId, ofOwn("thread.escalate", "never"));
      expect(yield* tells(from.id, to.id, "News on Wine")).toMatchObject({ isError: true });
    }),
  );

  it.effect("reports to the thread that started it after that has moved out of the family", () =>
    Effect.gen(function* () {
      const to = yield* thread();
      yield* choose(to.id, "full", "person");
      yield* say(to.id, call("start_project", { name: "Pier", task: "hello", level: "Standard", wait: false }));
      const from = yield* Effect.fromNullishOr((yield* startedBy(to.id))[0]);
      yield* quiet(from.id, 0);
      yield* (yield* Projects).move(from.projectId, null);
      expect(yield* tells(from.id, to.id, "News on Wine")).toMatchObject({ isError: false });
    }),
  );

  it.effect("keeps the limit of somebody outside on what is reported to the thread that started it", () =>
    Effect.gen(function* () {
      const to = yield* thread();
      yield* choose(to.id, "full", "person");
      yield* say(to.id, call("start_thread", { title: "Pier", task: "hello", level: "Standard", wait: false }));
      const from = yield* Effect.fromNullishOr((yield* startedBy(to.id))[0]);
      yield* quiet(from.id, 0);
      const who = yield* reaching([from, to], "full");
      const position = yield* lastOf(to.id);
      yield* write(who, from.id, telling(to.id, RISKY));
      const request = yield* askedAfter(to.id, position);
      expect(request.programs).toEqual([who.name]);
      expect(yield* levelsOver(to.id)).toEqual(["Full access", "Standard"]);
      yield* answer(request, "Declined");
    }),
  );

  it.effect("keeps delegation limits on new tasks to a subagent", () =>
    Effect.gen(function* () {
      const parent = yield* thread();
      yield* say(parent.id, call("delegate", { title: "Pier", task: "hello" }));
      yield* quiet(parent.id, 1);
      const child = yield* Effect.fromNullishOr((yield* childrenOf(parent.id))[0]);
      yield* choose(child.id, "full", "person");
      const position = yield* lastOf(child.id);
      yield* start(parent.id, telling(child.id, "Check again"));
      const [request] = yield* askedBy(parent.id);
      expect(request?.ask).toMatchObject({ action: { kind: "thread.escalate" } });
      yield* answer(request, "Approved");
      yield* settled(child.id, position);
      expect(yield* levelsOver(child.id)).toEqual(["Full access", "Standard"]);
    }),
  );

  it.effect("asks before sending between two root projects even without a wake", () =>
    Effect.gen(function* () {
      const from = yield* thread();
      const to = yield* thread();
      yield* start(from.id, telling(to.id, "hello", { wake: false }));
      const [request] = yield* askedBy(from.id);
      expect(request?.ask).toMatchObject({ action: { kind: "thread.send" } });
      yield* answer(request, "Declined");
    }),
  );

  it.effect("does not reuse approval to send after the other thread gains more rights", () =>
    Effect.gen(function* () {
      const from = yield* thread();
      const to = yield* thread();
      const position = yield* lastOf(to.id);
      yield* start(from.id, telling(to.id, RISKY));
      const [request] = yield* askedBy(from.id);
      expect(request?.ask).toMatchObject({ action: { kind: "thread.send" } });
      yield* choose(to.id, "full", "person");
      yield* answer(request, "Approved");
      yield* (yield* Threads).get(from.id).pipe(waitUntil("whoever asked to rest", ({ state }) => state !== "running"));
      expect(yield* lastOf(to.id)).toBe(position);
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

  it.effect("keeps the level of the other thread only once the person has allowed that very message", () =>
    Effect.gen(function* () {
      const { from, to } = yield* harbour;
      const position = yield* lastOf(to.id);
      const requests = yield* Requests;
      yield* start(from.id, telling(to.id, RISKY));
      const [refused] = yield* askedBy(from.id);
      expect(refused?.ask).toMatchObject({
        action: { kind: "thread.escalate" },
        doubt: expect.stringMatching(/Full access.*Standard/),
      });
      yield* answer(refused, "Declined");
      yield* (yield* Threads).get(from.id).pipe(waitUntil("whoever asked to rest", ({ state }) => state !== "running"));
      expect(yield* lastOf(to.id)).toBe(position);

      yield* start(from.id, telling(to.id, RISKY));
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
      expect(yield* tells(from.id, to.id, RISKY)).toMatchObject({ isError: false });
      next = { _tag: "Ask" };
      expect(seen[0]).toMatchObject({
        action: { kind: "thread.escalate" },
        doubt: expect.stringContaining("Full access"),
      });
      expect(resultOf(yield* settled(to.id, position))).toMatchObject({ isError: false });
    }),
  );

  it.effect("holds others to their limit in a thread with such a level, whatever the agent between asks for", () =>
    Effect.gen(function* () {
      const { from, to } = yield* harbour;
      const who = yield* reaching([from, to], "full");

      const position = yield* lastOf(to.id);
      yield* write(who, from.id, telling(to.id, RISKY));
      yield* answer((yield* askedBy(from.id))[0], "Approved");
      const request = yield* askedAfter(to.id, position);
      expect(request.programs).toEqual([who.name]);
      expect(yield* levelsOver(to.id)).toEqual(["Full access", "Standard"]);
      yield* answer(request, "Declined");
      yield* settled(to.id, position);
      // The person's own word is free of it.
      expect(resultOf(yield* say(to.id, "hello"))).toBeUndefined();
    }),
  );

  it.effect("takes no level off a message that was allowed, if others got a hand in it meanwhile", () =>
    Effect.gen(function* () {
      const { from, to } = yield* harbour;
      yield* tellAs(yield* reaching([from, to], "full"), from.id, "hello");
      const position = yield* lastOf(to.id);
      const by = { threadId: from.id, callId: CallId.make("allowed before"), isAwaited: false };
      yield* (yield* Threads).tell(to.id, { by, text: "hello" });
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
        text: telling(to.id, RISKY),
        via: { name: "#quay" },
        before: [],
        at: 1,
      });
      yield* (yield* AgentRunner).wake(from.id);
      yield* (yield* ThreadEvents).publish({ _tag: "Wakes" });
      yield* answer((yield* askedBy(from.id))[0], "Approved");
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

  it.effect("asks for a higher level even when the person did not choose it by hand", () =>
    Effect.gen(function* () {
      const { from, to } = yield* harbour;
      yield* choose(to.id, "full");
      for (const old of [{ force: true }, { keep_level: true }]) {
        expect(yield* tells(from.id, to.id, RISKY, old)).toMatchObject({
          isError: true,
          text: expect.stringContaining("Unknown argument"),
        });
      }
      yield* start(from.id, telling(to.id, RISKY));
      const [request] = yield* askedBy(from.id);
      expect(request?.ask).toMatchObject({ action: { kind: "thread.escalate" } });
      yield* answer(request, "Declined");
    }),
  );
});

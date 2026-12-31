// @module-tag database
import { timeOf } from "@loft/database/time";
import { DAY } from "@loft/domain/settling";
import { LOFT } from "@loft/domain/Subscription";
import { waitUntil } from "@loft/domain/testing/waiting";
import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import { expect, layer } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { answerRequest } from "../src/actions/answerRequest.ts";
import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Subscriptions } from "../src/events/Subscriptions.ts";
import { Projects } from "../src/projects/Projects.ts";
import { PutAway } from "../src/threads/PutAway.ts";
import { Threads } from "../src/threads/Threads.ts";
import {
  askedFor,
  environment,
  leftCall,
  outcomeIn,
  say,
  start,
  thread,
  unasked,
  zone,
} from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, linesIn, make, untilMade } from "./support/plain.ts";
import { linkTo } from "./support/threads.ts";

const settle = (id: ProjectId, settled = true) => Effect.flatMap(Projects, ({ update }) => update(id, { settled }));
const isSettled = (id: ProjectId) =>
  Effect.map(
    Effect.flatMap(Projects, ({ get }) => get(id)),
    ({ settled }) => settled,
  );
const away = (...threads: ReadonlyArray<{ readonly id: ThreadId }>) =>
  Effect.gen(function* () {
    const found = yield* (yield* PutAway).among(threads.map(({ id }) => id));
    return threads.map(({ id }) => found.get(id));
  });
const seen = Effect.fnUntraced(function* (...ids: ReadonlyArray<ThreadId>) {
  const threads = yield* Threads;
  yield* Effect.forEach(ids, (id) => threads.update(id, { unread: false }));
});

// With a whole Loft, as who is put away comes of what projects, threads and plugins say together.
layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })("who is put away", (it) => {
  it.effect("is a thread that a person has settled, or their project, and none whose agent works", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const [open, closed, done, works] = [yield* thread(), yield* thread(), yield* thread(), yield* thread()];
      yield* (yield* Threads).update(closed.id, { settled: true });
      yield* settle(done.projectId);
      yield* settle(works.projectId);
      yield* sql`UPDATE threads SET state = 'running' WHERE id = ${works.id}`;
      expect(yield* away(open, closed, done, works)).toEqual([undefined, "thread", "project", undefined]);
      yield* sql`UPDATE threads SET state = 'idle' WHERE id = ${works.id}`;
      expect(yield* away(works)).toEqual(["project"]);
      yield* settle(done.projectId, false);
      expect(yield* away(done)).toEqual([undefined]);
    }),
  );

  it.effect("is nobody any more whose thread a person opens again, also in a settled project", () =>
    Effect.gen(function* () {
      const one = yield* thread();
      const { update } = yield* Threads;
      yield* update(one.id, { settled: true });
      yield* settle(one.projectId);
      yield* update(one.id, { unread: false });
      expect(yield* away(one)).toEqual(["thread"]);
      yield* update(one.id, { settled: false });
      expect(yield* away(one)).toEqual([undefined]);
      // One that has settled by itself in there is not written down as that.
      yield* settle(one.projectId);
      yield* update(one.id, { settled: false });
      expect(yield* away(one)).toEqual([undefined]);
    }),
  );

  it.effect("goes by what is inside as well, also where that has settled by itself", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const whole = yield* thread();
      yield* settle(whole.projectId);
      // Somebody begins something in it.
      const part = yield* unasked([], whole.projectId);
      const longAgo = timeOf((yield* Clock.currentTimeMillis) - 8 * DAY);
      yield* seen(part.id);
      yield* sql`UPDATE threads SET state = 'idle', updated_at = ${longAgo} WHERE id = ${part.id}`;
      yield* sql`DELETE FROM thread_inbox WHERE thread_id = ${part.id}`;
      yield* sql`UPDATE projects SET touched_at = ${longAgo} WHERE id = ${part.projectId}`;
      // All of that is looked at only now and then.
      const [by] = yield* away(whole).pipe(waitUntil("it to be put away", ([one]) => one !== undefined));
      expect(by).toBe("project");
    }),
  );

  it.effect("is nobody whose project needs the person, which is back once they have answered", () =>
    Effect.gen(function* () {
      const { id, projectId } = yield* thread();
      const { id: beside } = yield* (yield* Threads).fork(id, 2);
      const asked = yield* askedFor(
        id,
        call("ask_for_credential", { need: "To buy", kind: "token", service: "a shop" }),
      );
      yield* settle(projectId);
      expect(yield* away({ id: beside })).toEqual([undefined]);
      yield* answerRequest(asked.id, { _tag: "Declined" });
      expect(yield* isSettled(projectId)).toBeNull();
      yield* (yield* AgentRunner).stop(id);
    }),
  );

  it.effect("is told what others did meanwhile once its project is opened again, and not before", () =>
    Effect.gen(function* () {
      const [one, two] = [yield* thread(), yield* thread()];
      const threads = yield* Threads;
      const wakes = Effect.map(threads.itemsAfter(one.id, 0), (items) =>
        items.flatMap(({ content }) => (content._tag === "Wake" ? content.happenings : [])),
      );
      yield* (yield* Subscriptions).subscribe(one.id, {
        server: LOFT,
        event: "thread.ended",
        arguments: { thread: linkTo(two.id) },
        note: "Look at it",
        until: { events: null, at: null },
      });
      yield* settle(one.projectId);
      yield* say(two.id, "first");
      yield* say(two.id, "second");
      expect(yield* wakes).toEqual([]);
      expect((yield* threads.get(one.id)).state).toBe("idle");
      yield* settle(one.projectId, false);
      const told = yield* wakes.pipe(waitUntil("it to be told", (all) => all.length > 0));
      expect(told).toMatchObject([{ _tag: "Event", event: "thread.ended", notes: ["Look at it"] }]);
    }),
  );

  it.effect("is woken by the end of a foreground command left for a message, and its project is back with it", () =>
    Effect.gen(function* () {
      const env = yield* environment((yield* zone).id);
      const { id, projectId } = yield* thread([env]);
      const file = `${env.cwd}/go`;
      const began = `${env.cwd}/began`;
      yield* start(id, call("bash", { command: `echo ready > ${began}; ${untilMade(file)}` }));
      yield* linesIn(began, 1);
      yield* say(id, "What is running?");
      yield* leftCall(id);
      yield* settle(projectId);
      expect(yield* away({ id })).toEqual(["project"]);
      yield* make(file);
      yield* outcomeIn(id);
      expect(yield* isSettled(projectId)).toBeNull();
    }),
  );
});

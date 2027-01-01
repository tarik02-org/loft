// @module-tag database
import { ask } from "@loft/database/Store";
import { ModelId } from "@loft/domain/Model";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, layer } from "@effect/vitest";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { ThreadStore } from "../src/history/ThreadStore.ts";
import { Terminals } from "../src/terminals/Terminals.ts";
import { Threads } from "../src/threads/Threads.ts";
import { Projects } from "../src/projects/Projects.ts";
import { attach, attached, environment, removeProject, say, start, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { linesIn, programEnd, utf8 } from "./support/plain.ts";
import { childrenOf } from "./support/threads.ts";

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("marks a thread unread when its agent ends, until somebody looks", () =>
    Effect.gen(function* () {
      const threads = yield* Threads;
      const { id } = yield* thread();
      const unread = Effect.map(threads.get(id), (found) => found.unread);
      const ended = yield* unread;
      yield* threads.update(id, { unread: false });
      const seen = yield* unread;
      yield* say(id, "more");
      const again = yield* unread;
      expect({ ended, seen, again }).toEqual({ ended: true, seen: false, again: true });
    }),
  );

  it.effect("moves a project up when a person writes, not when an agent works", () =>
    Effect.gen(function* () {
      const threads = yield* Threads;
      const projects = yield* Projects;
      const { id, projectId } = yield* thread();
      const touched = Effect.map(projects.get(projectId), ({ touchedAt }) => touchedAt);
      const before = yield* touched;
      yield* Clock.currentTimeMillis.pipe(waitUntil("a later time than that", (now) => now > before));
      yield* threads.enqueue(id, {
        source: "subagent",
        report: { threadId: id, title: "helper", state: "done", text: "a report" },
      });
      yield* threads.setState(id, "running");
      yield* threads.setState(id, "idle");
      const byAgent = (yield* touched) === before;
      yield* say(id, "hello");
      const byPerson = (yield* touched) > before;
      expect({ byAgent, byPerson }).toEqual({ byAgent: true, byPerson: true });
    }),
  );

  it.effect("keeps pinned projects in the order people give them", () =>
    Effect.gen(function* () {
      const projects = yield* Projects;
      const made = [yield* thread(), yield* thread(), yield* thread()];
      const ids = made.map(({ projectId }) => projectId);
      const order = Effect.map(projects.list, (all) =>
        all
          .filter(({ id, pin }) => pin !== null && ids.includes(id))
          .toSorted((one, other) => (one.pin ?? 0) - (other.pin ?? 0))
          .map(({ id }) => ids.indexOf(id)),
      );
      const [a, b, c] = ids;
      if (a === undefined || b === undefined || c === undefined) {
        return yield* Effect.die(new Error("There are three projects"));
      }
      yield* projects.update(b, { pinned: true });
      yield* projects.update(a, { pinned: true });
      yield* projects.update(b, { pinned: true, settled: false });
      const first = yield* order;
      yield* projects.pin([c, a]);
      const second = yield* order;
      yield* projects.update(b, { pinned: true });
      const pinned = first;
      const arranged = second;
      const again = yield* order;

      expect({ pinned, arranged, again }).toEqual({ pinned: [1, 0], arranged: [2, 0], again: [2, 0, 1] });
    }),
  );

  it.effect("has a project settle only by hand from when a person says so, and leaves the rest of it as it is", () =>
    Effect.gen(function* () {
      const projects = yield* Projects;
      const { projectId } = yield* thread();
      const before = yield* projects.get(projectId);
      const kept = yield* projects.update(projectId, { settlesOnlyByHand: true });
      const settled = yield* projects.update(projectId, { settled: true });
      expect(kept).toEqual({ ...before, settlesOnlyByHand: true });
      expect(settled).toEqual({ ...kept, settled: true });
      expect((yield* projects.update(projectId, { settlesOnlyByHand: false })).settlesOnlyByHand).toBe(false);
    }),
  );

  it.effect("brings a snoozed project back in its place once it was looked at, and at once when somebody writes", () =>
    Effect.gen(function* () {
      const projects = yield* Projects;
      const { id, projectId } = yield* thread();
      const { touchedAt } = yield* projects.get(projectId);
      const later = Date.now() + 3_600_000;
      const snoozed = yield* projects.update(projectId, { snoozedUntil: later });
      const early = yield* projects.update(projectId, { snoozedUntil: null });

      const soon = Date.now() + 50;
      yield* projects.update(projectId, { snoozedUntil: soon });
      yield* Clock.currentTimeMillis.pipe(waitUntil("the time that it was snoozed until", (now) => now > soon));
      const looked = yield* projects.update(projectId, { snoozedUntil: null });

      yield* projects.update(projectId, { snoozedUntil: later });
      yield* say(id, "hello");
      const states = {
        snoozed: snoozed.snoozedUntil === later,
        early: early.touchedAt === touchedAt,
        looked: looked.touchedAt === soon,
        written: (yield* projects.get(projectId)).snoozedUntil,
      };
      expect(states).toEqual({ snoozed: true, early: true, looked: true, written: null });
    }),
  );

  it.effect("removes a project while its agents work, with all it had", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const threads = yield* Threads;
      const env = yield* environment((yield* zone).id);
      const kept = yield* thread([env]);
      const doomed = yield* thread([env]);
      const [mine, shared] = [yield* attach("mine.txt", utf8("only here")), yield* attach("a.txt", utf8("in both"))];
      const copy = yield* attach("b.txt", utf8("in both"));
      yield* threads.enqueue(kept.id, { source: "user", text: "", attachmentIds: [copy.id] });
      yield* threads.enqueue(doomed.id, { source: "user", text: "", attachmentIds: [mine.id, shared.id] });
      yield* (yield* Terminals).open(doomed.projectId, env);
      yield* start(
        doomed.id,
        `& $ echo $$ > ${env.cwd}/pid; while true; do echo on >> ${env.cwd}/log; sleep 0.1; done`,
      );
      yield* linesIn(`${env.cwd}/log`, 2);
      const family = [doomed.id, ...(yield* childrenOf(doomed.id)).map(({ id }) => id)];

      const sessions = sql<{ native: string }>`
        SELECT native FROM engine_sessions WHERE thread_id::text = ANY(${family})
      `;
      const natives = (yield* sessions).map(({ native }) => native);
      yield* removeProject(doomed.projectId);
      const stopped = yield* programEnd(`${env.cwd}/pid`);
      const records = yield* sql`SELECT 1 FROM plugin_pi.sessions WHERE id = ANY(${natives})`;
      const bytes = (yield* Effect.exit(attached(mine.id)))._tag;
      const left = (yield* ask((yield* ThreadStore).list)).filter(
        ({ projectId }) => projectId === doomed.projectId,
      ).length;
      const histories = [natives.length, records.length];
      const files = [bytes, new TextDecoder().decode(yield* attached(copy.id))];
      const others = (yield* threads.get(kept.id)).id === kept.id;
      expect({ left, histories, files }).toEqual({ left: 0, histories: [2, 0], files: ["Failure", "in both"] });
      expect({ stopped, others }).toEqual({ stopped: true, others: true });
    }),
  );

  it.effect("removes a project whose thread was never run", () =>
    Effect.gen(function* () {
      const threads = yield* Threads;
      const { id, projectId } = yield* threads.start("user", {
        place: { parentId: null, environmentIds: [] },
        model: ModelId.make("demo/echo"),
        effort: null,
        message: { text: "never woken", attachmentIds: [] },
      });
      yield* removeProject(projectId);
      yield* (yield* AgentRunner).wake(id);
      const gone = (yield* Effect.exit(threads.get(id)))._tag;
      expect(gone).toBe("Failure");
    }),
  );
});

// @module-tag database
import { ask } from "@loft/database/Store";
import type { ProjectId } from "@loft/domain/Project";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, layer } from "@effect/vitest";
import { now } from "@loft/database/time";

import { deleteProject } from "../src/actions/deleteProject.ts";
import { forgetDeleted } from "../src/actions/ForgetDeletedLive.ts";
import { makeOwnSubjects } from "../src/events/ownEvents.ts";
import { makeSubscriptionChanges } from "../src/events/subscriptionChanges.ts";
import { makeSubscriptionNews } from "../src/events/subscriptionNews.ts";
import { makeWatching } from "../src/events/watching.ts";
import { Subscriptions } from "../src/events/Subscriptions.ts";
import { SubscriptionStoreLive } from "../src/events/SubscriptionStoreLive.ts";
import { ThreadStore } from "../src/history/ThreadStore.ts";
import { ThreadStoreLive } from "../src/history/ThreadStoreLive.ts";
import { Projects } from "../src/projects/Projects.ts";
import { Search } from "../src/search/Search.ts";
import { Threads } from "../src/threads/Threads.ts";
import { HappeningStoreLive } from "../src/threads/HappeningStoreLive.ts";
import { Waiting } from "../src/threads/Waiting.ts";
import { environment, say, start, thread, unasked, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { linesIn, programEnd } from "./support/plain.ts";

/** Has a project be deleted so many days ago. */
const daysAgo = Effect.fnUntraced(function* (id: ProjectId, days: number) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE projects SET deleted_at = deleted_at - make_interval(days => ${days}) WHERE id = ${id}`;
});

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })("a deleted project", (it) => {
  it.effect("is stopped and seen nowhere, and comes back with all it had, at rest", () =>
    Effect.gen(function* () {
      const projects = yield* Projects;
      const threads = yield* Threads;
      const search = yield* Search;
      const env = yield* environment((yield* zone).id);
      const { id, projectId } = yield* thread([env]);
      yield* say(id, "The zanzibar tide");
      yield* start(id, `$ echo $$ > ${env.cwd}/pid; while true; do echo on >> ${env.cwd}/log; sleep 0.1; done`);
      yield* linesIn(`${env.cwd}/log`, 2);
      const found = Effect.map(search.find({ words: "zanzibar" }), (all) => all.threads.length);
      const seen = Effect.gen(function* () {
        return {
          project: (yield* projects.list).some((one) => one.id === projectId),
          thread: (yield* ask((yield* ThreadStore).list)).some((one) => one.id === id),
          byId: (yield* Effect.exit(threads.get(id)))._tag,
          found: yield* found,
        };
      });
      const before = yield* seen;
      yield* deleteProject(projectId);
      const isStopped = yield* programEnd(`${env.cwd}/pid`);
      const meanwhile = yield* seen;
      const waits = (yield* (yield* Waiting).all).has(id);
      const told = yield* projects.deletedWith(id);
      const restored = yield* projects.restore(projectId);
      const again = yield* projects.restore(projectId);
      expect(before).toEqual({ project: true, thread: true, byId: "Success", found: 1 });
      expect(isStopped).toBe(true);
      expect(meanwhile).toEqual({ project: false, thread: false, byId: "Failure", found: 0 });
      expect(waits).toBe(false);
      expect(told).toMatchObject({ id: projectId, inside: 0 });
      expect(yield* seen).toEqual(before);
      expect((yield* threads.get(id)).state).toBe("idle");
      expect(restored.environmentIds).toEqual([env.id]);
      expect(again.id).toBe(projectId);
      yield* say(id, "And now?");
    }),
  );

  it.effect("keeps what its threads wait for, and hears nothing meanwhile", () =>
    Effect.gen(function* () {
      const time = yield* now;
      const projects = yield* Projects;
      const subscriptions = yield* Subscriptions;
      const { id, projectId } = yield* unasked([]);
      const sql = yield* SqlClient.SqlClient;
      yield* sql`
        INSERT INTO subscriptions (thread_id, server, event, arguments, note, started_at, state_at, created_at)
        VALUES (${id}, 'Loft', 'thread.ended', '{}', 'Look at it', ${yield* now}, ${time}, ${time})
      `;
      const listed = Effect.map(subscriptions.list, (all) => all.filter(({ threadId }) => threadId === id));
      const before = yield* listed;
      const subjects = yield* makeOwnSubjects();
      const watcher = yield* makeWatching({
        subscriptions: yield* makeSubscriptionChanges(),
        news: yield* makeSubscriptionNews(),
        subjects: {
          // Delete after the sweep has selected the subscription, just before it looks up the subject.
          isOver: (subscription) =>
            Effect.andThen(Effect.orDie(projects.setAside([projectId])), subjects.isOver(subscription)),
        },
      });
      yield* watcher.sweep;
      const meanwhile = yield* listed;
      yield* projects.restore(projectId);
      expect(before).toHaveLength(1);
      expect(meanwhile).toEqual([]);
      expect(yield* listed).toMatchObject([{ state: { _tag: "Active" } }]);
    }).pipe(Effect.provide(Layer.mergeAll(SubscriptionStoreLive, ThreadStoreLive, HappeningStoreLive))),
  );

  it.effect("goes for good after 30 days, with those that went with it", () =>
    Effect.gen(function* () {
      const projects = yield* Projects;
      const sql = yield* SqlClient.SqlClient;
      const [old, young] = [yield* unasked([]), yield* unasked([])];
      yield* deleteProject(old.projectId);
      yield* deleteProject(young.projectId);
      yield* daysAgo(old.projectId, 31);
      yield* daysAgo(young.projectId, 29);
      yield* forgetDeleted;
      const left = yield* sql`SELECT id::text FROM threads WHERE id IN ${sql.in([old.id, young.id])}`;
      expect(left).toEqual([{ id: young.id }]);
      expect((yield* Effect.exit(projects.restore(old.projectId)))._tag).toBe("Failure");
      expect((yield* projects.restore(young.projectId)).id).toBe(young.projectId);
    }),
  );
});

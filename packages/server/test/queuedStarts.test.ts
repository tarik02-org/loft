// @module-tag database
import { mentionHref } from "@loft/domain/Mention";
import { stays, waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as FileSystem from "effect/FileSystem";
import { expect, layer } from "@effect/vitest";

import { deleteProject } from "../src/actions/deleteProject.ts";
import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { ThreadInbox } from "../src/history/ThreadInbox.ts";
import { Projects } from "../src/projects/Projects.ts";
import { Threads } from "../src/threads/Threads.ts";
import { Waiting } from "../src/threads/Waiting.ts";
import { atOnce } from "./support/atOnce.ts";
import { environment, quiet, say, thread, zone } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart } from "./support/loft/loftTest.ts";
import { call, linesIn, make, reportsIn, resultOf, untilMade } from "./support/plain.ts";
import { ofOwn, projectSays } from "./support/policies.ts";
import { configure } from "./support/saidSettings.ts";
import { projectIn, startedBy } from "./support/threads.ts";

// That agents of a real server wait for their turn, and begin: the rules of that are in `startQueue.test.ts`.

/** An agent of which one may be at work, and a folder where those that it starts write that they have begun. */
const dispatcher = Effect.gen(function* () {
  const { id: zoneId } = yield* zone;
  const env = yield* environment(zoneId);
  const parent = yield* projectIn(zoneId, { name: "Meridian", settings: { startedAtOnce: 1 } });
  yield* projectSays(parent.id, ofOwn("projects", "allow"));
  const asker = yield* thread([env], parent.id);
  const log = `${env.cwd}/log`;
  const project = (name: string, then = "true") =>
    say(
      asker.id,
      call("start_project", { name, task: `$ echo ${name} >> ${log}; ${then}`, environments: [env.name] }),
    ).pipe(Effect.map(resultOf));
  const named = (name: string) =>
    startedBy(asker.id).pipe(
      Effect.map((all) => all.find(({ title }) => title === name)),
      Effect.flatMap(Effect.fromNullishOr),
    );
  return { asker, cwd: env.cwd, log, project, named };
});
const begunIn = (log: string) =>
  Effect.map(
    Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readFileString(log)),
    (text) => text.trim().split("\n"),
  );

layer(LoftThatStops(), { excludeTestServices: true, timeout: "2 minutes" })("what agents start", (it) => {
  it.effect("keeps the queued task's actual delegation ceiling under a higher project default", () =>
    onServer(
      Effect.gen(function* () {
        const { asker, project, named, cwd, log } = yield* dispatcher;
        yield* configure(asker.projectId, { settings: { level: "full" } });
        yield* (yield* Threads).update(asker.id, { level: "work" });
        yield* project("one", untilMade(`${cwd}/go`));
        yield* linesIn(log, 1);
        yield* say(asker.id, call("start_thread", { title: "two", task: "test" }));
        const two = yield* named("two");
        expect(two.queuedAt).toBeDefined();
        yield* make(`${cwd}/go`);
        expect(reportsIn(yield* quiet(asker.id, 2))).toContainEqual(
          expect.objectContaining({ threadId: two.id, state: "done" }),
        );
      }),
    ),
  );

  it.effect("refuses work that would gain permissions in another project while queued", () =>
    onServer(
      Effect.gen(function* () {
        const { asker, project, named, cwd, log } = yield* dispatcher;
        const parent = yield* Effect.fromNullishOr((yield* (yield* Projects).get(asker.projectId)).parentId);
        yield* project("one", untilMade(`${cwd}/go`));
        yield* linesIn(log, 1);
        yield* say(
          asker.id,
          call("start_thread", { project: mentionHref({ kind: "project", id: parent }), title: "two", task: "test" }),
        );
        const two = yield* named("two");
        expect(two.queuedAt).toBeDefined();
        yield* projectSays(asker.projectId, ofOwn("commands", "ask", "dock"));
        yield* make(`${cwd}/go`);
        expect(reportsIn(yield* quiet(asker.id, 2))).toContainEqual(
          expect.objectContaining({ threadId: two.id, state: "failed" }),
        );
      }),
    ),
  );

  it.effect("waits for its turn, over a restart too, begins once, and is told of as any other", () =>
    Effect.gen(function* () {
      const seen = yield* onServer(
        Effect.gen(function* () {
          const all = yield* dispatcher;
          yield* all.project("one", untilMade(`${all.cwd}/go`));
          yield* linesIn(all.log, 1);
          const result = yield* all.project("two");
          return { ...all, result, two: yield* all.named("two") };
        }),
      );
      expect(seen.result).toMatchObject({ isError: false, text: expect.stringContaining("waits for its turn") });
      expect(seen.two).toMatchObject({ state: "idle", queuedAt: expect.any(Number) });
      yield* restart();
      const waits = yield* onServer(Effect.flatMap(Waiting, ({ of }) => of(seen.two.id)));
      expect(waits).toMatchObject([{ _tag: "Turn", name: "its turn" }]);
      const isWaiting = Effect.map(
        Effect.flatMap(Threads, ({ get }) => get(seen.two.id)),
        ({ state, queuedAt }) => state === "idle" && queuedAt !== undefined,
      );
      expect(yield* onServer(isWaiting.pipe(stays((is) => is)))).toBe(true);
      expect(yield* onServer(begunIn(seen.log))).not.toContain("two");
      yield* onServer(make(`${seen.cwd}/go`));
      const items = yield* onServer(quiet(seen.asker.id, 2));
      const begun = yield* onServer(begunIn(seen.log));
      expect(begun.filter((name) => name !== "one")).toEqual(["two"]);
      expect(reportsIn(items).map(({ title, state }) => [title, state])).toEqual([
        ["one", "done"],
        ["two", "done"],
      ]);
    }),
  );

  it.effect("does not report a stop that rolled back, even if a different server goes on with the work", () =>
    Effect.gen(function* () {
      const before = yield* onServer(
        Effect.gen(function* () {
          const { asker, cwd, log, project, named } = yield* dispatcher;
          yield* project("one", untilMade(`${cwd}/go`));
          yield* linesIn(log, 1);
          yield* project("two");
          const two = yield* named("two");
          const sql = yield* SqlClient.SqlClient;
          const runner = yield* AgentRunner;

          yield* sql`
            CREATE FUNCTION break_stop() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN RAISE EXCEPTION 'could not cancel'; END $$
          `;
          for (const fail of [
            sql`CREATE TRIGGER breaking BEFORE UPDATE OF held ON thread_inbox
            FOR EACH ROW WHEN (NEW.held) EXECUTE FUNCTION break_stop()`,
            sql`CREATE TRIGGER breaking AFTER INSERT ON thread_inbox
            FOR EACH ROW WHEN (NEW.message->>'_tag' = 'Report') EXECUTE FUNCTION break_stop()`,
          ]) {
            const stopped = yield* Effect.acquireUseRelease(
              fail,
              () => Effect.exit(runner.stop(two.id)),
              () => Effect.orDie(sql`DROP TRIGGER breaking ON thread_inbox`),
            );
            expect(stopped._tag).toBe("Failure");
            expect((yield* (yield* Threads).get(two.id)).queuedAt).toBeDefined();
            expect(yield* (yield* ThreadInbox).unanswered(two.id)).toMatchObject([{ askedBy: asker.id, isTask: true }]);
          }
          return { asker, cwd, log, two };
        }),
      );

      const { asker, cwd, log, two } = before;
      yield* restart();
      yield* onServer(make(`${cwd}/go`));
      const reports = reportsIn(yield* onServer(quiet(asker.id, 2)));
      expect(reports.filter(({ threadId }) => threadId === two.id)).toMatchObject([{ state: "done" }]);
      expect((yield* onServer(begunIn(log))).filter((name) => name === "two")).toHaveLength(1);
    }),
  );

  it.effect("does not say it never began if another connection took it from the queue first", () =>
    onServer(
      Effect.gen(function* () {
        const { asker, cwd, log, project, named } = yield* dispatcher;
        yield* project("one", untilMade(`${cwd}/go`));
        yield* linesIn(log, 1);
        yield* project("two");
        const two = yield* named("two");
        const threads = yield* Threads;
        const runner = yield* AgentRunner;
        yield* atOnce(threads.goOn(two.id), runner.stop(two.id));
        yield* make(`${cwd}/go`);
        const reports = reportsIn(yield* quiet(asker.id, 1));
        expect(
          reports.some(({ threadId, text }) => threadId === two.id && text === "It was stopped before it began."),
        ).toBe(false);
      }),
    ),
  );

  it.effect("begins for the person, not for one who stops it, and is gone with its project", () =>
    onServer(
      Effect.gen(function* () {
        const { asker, cwd, log, project, named } = yield* dispatcher;
        const threads = yield* Threads;
        const runner = yield* AgentRunner;
        yield* project("one", untilMade(`${cwd}/go`));
        yield* linesIn(log, 1);
        yield* Effect.forEach(["two", "three", "four"], (name) => project(name), { discard: true });
        const [two, three, four] = yield* Effect.all([named("two"), named("three"), named("four")]);
        yield* runner.goOn(two.id);
        yield* linesIn(log, 2);
        yield* runner.stop(three.id);
        yield* deleteProject(four.projectId);
        yield* make(`${cwd}/go`);
        yield* startedBy(asker.id).pipe(
          waitUntil("all of them at rest", (all) => all.every(({ state }) => state !== "running")),
        );
        expect(yield* begunIn(log)).toEqual(["one", "two"]);
        yield* (yield* Projects).restore(four.projectId);
        for (const { id } of [three, four]) {
          const { state, held, queuedAt } = yield* threads.get(id);
          expect({ state, held, queuedAt }).toEqual({ state: "idle", held: 1, queuedAt: undefined });
        }
      }),
    ),
  );
});

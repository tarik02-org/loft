// @module-tag database
import { ModelId } from "@loft/domain/Model";
import type { ProjectId } from "@loft/domain/Project";
import type { Settings } from "@loft/domain/Settings";
import type { ZoneId } from "@loft/domain/Zone";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, layer } from "@effect/vitest";

import { Projects } from "../src/projects/Projects.ts";
import { previewMove } from "../src/actions/previewMove.ts";
import { ThreadEvents } from "../src/threads/ThreadEvents.ts";
import { Threads } from "../src/threads/Threads.ts";
import { environment, removeProject, say, start, thread, unasked, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { linesIn, programEnd } from "./support/plain.ts";
import { projectIn } from "./support/threads.ts";

const parent = Effect.fnUntraced(function* (
  name: string,
  settings: Settings = {},
  { zoneId = null, parentId = null }: { zoneId?: ZoneId | null; parentId?: ProjectId | null } = {},
) {
  return yield* projectIn(zoneId, { parentId, name, settings });
});
const instructionsOf = Effect.fnUntraced(function* (id: ProjectId) {
  const { settings } = yield* (yield* Projects).equipped(id);
  return settings.instructions.map(({ value }) => value);
});

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect(
    "asks what becomes of those inside one that is deleted: up one place, or gone with it while they work",
    () =>
      Effect.gen(function* () {
        const projects = yield* Projects;
        const threads = yield* Threads;
        const { id: zoneId } = yield* zone;
        const env = yield* environment(zoneId);
        const top = yield* parent("top", { instructions: "Top." }, { zoneId });
        const middle = yield* parent("middle", { instructions: "Middle." }, { parentId: top.id });
        const child = yield* thread([env], middle.id);
        const refused = yield* Effect.flip(removeProject(middle.id));
        yield* start(child.id, `$ echo $$ > ${env.cwd}/pid; while true; do echo on >> ${env.cwd}/log; sleep 0.1; done`);
        yield* linesIn(`${env.cwd}/log`, 2);
        yield* removeProject(middle.id, "keep");
        const working = (yield* threads.get(child.id)).state;
        const lifted = {
          parentId: (yield* projects.get(child.projectId)).parentId,
          said: yield* instructionsOf(child.projectId),
        };

        yield* removeProject(top.id, "remove");
        const isStopped = yield* programEnd(`${env.cwd}/pid`);
        const seen = {
          top: top.id,
          refused,
          working,
          lifted,
          isStopped,
          left: (yield* projects.list).filter(({ id }) => [top.id, child.projectId].includes(id)).length,
        };
        expect(seen.refused).toMatchObject({ _tag: "Rejected", reason: { _tag: "InUse" } });
        expect(seen.working).toBe("running");
        expect(seen.lifted).toEqual({ parentId: seen.top, said: ["Top."] });
        expect(seen.isStopped).toBe(true);
        expect(seen.left).toBe(0);
      }),
  );

  it.effect("counts what a deleted child has cost for its parent", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const top = yield* parent("dear");
      const { projectId } = yield* unasked([], top.id);
      const quarter = "2026-01-01T10:00Z";
      for (const [id, spent] of [
        [top.id, 1],
        [projectId, 2],
      ] as const) {
        yield* sql`
          INSERT INTO plugin_usage.by_quarter (quarter, project_id, model, input, output, cache_read, cache_write, cost, unpriced)
          VALUES (${quarter}, ${id}, 'priced', 1, 1, 0, 0, ${spent}, 0)
        `;
      }
      yield* removeProject(projectId);
      const cost =
        yield* sql`SELECT cost, input::int FROM plugin_usage.by_quarter WHERE project_id = ${top.id} AND model = 'priced'`;
      expect(cost).toEqual([{ cost: 3, input: 2 }]);
    }),
  );

  it.effect(
    "settles what rests inside with a parent, and brings a snoozed parent back when something is written inside",
    () =>
      Effect.gen(function* () {
        const projects = yield* Projects;
        const { id: zoneId } = yield* zone;
        const env = yield* environment(zoneId);
        const top = yield* parent("top", {}, { zoneId });
        const [rests, works] = [yield* thread([], top.id), yield* thread([env], top.id)];
        yield* start(works.id, `$ echo on >> ${env.cwd}/log; sleep 30`);
        yield* linesIn(`${env.cwd}/log`, 1);
        yield* projects.update(top.id, { settled: true });
        const settledOf = (id: ProjectId) => Effect.map(projects.get(id), ({ settled }) => settled);
        const settled = [
          yield* settledOf(top.id),
          yield* settledOf(rests.projectId),
          yield* settledOf(works.projectId),
        ];

        const { touchedAt } = yield* projects.update(top.id, { snoozedUntil: Date.now() + 3_600_000 });
        yield* (yield* Threads).enqueue(rests.id, { source: "event", happenings: [], ceiling: null });
        // As whoever has something for a thread does. By itself, the server looks once a minute.
        yield* (yield* ThreadEvents).publish({ _tag: "Wakes" });
        const byEvent = yield* projects
          .get(top.id)
          .pipe(waitUntil("the thread to be woken", ({ snoozedUntil }) => snoozedUntil === null));
        yield* say(rests.id, "hello");
        const byPerson = yield* projects.get(top.id);
        const seen = {
          settled,
          open: yield* settledOf(rests.projectId),
          byEvent: [byEvent.snoozedUntil, byEvent.touchedAt === touchedAt, byEvent.settled],
          isUp: byPerson.touchedAt > touchedAt,
        };
        expect(seen.settled).toEqual([true, true, null]);
        expect(seen.open).toBeNull();
        expect(seen.byEvent).toEqual([null, true, true]);
        expect(seen.isUp).toBe(true);
      }),
  );

  it.effect("begins with the name that a person gave it, and has the thread itself, however many are called so", () =>
    Effect.gen(function* () {
      const [projects, threads] = [yield* Projects, yield* Threads];
      const { id: zoneId } = yield* zone;
      const env = yield* environment(zoneId);
      const begin = Effect.fnUntraced(function* (parentId: ProjectId | null) {
        const started = yield* threads.start("user", {
          place: { parentId, environmentIds: [env.id], zoneId, name: "Boats" },
          model: ModelId.make("demo/echo"),
          effort: null,
          message: { text: "Which ones are there?", attachmentIds: [] },
        });
        yield* threads.update(started.id, { title: "Another title" });
        return yield* projects.get(started.projectId);
      });
      const [first, second] = [yield* begin(null), yield* begin(null)];
      const inside = yield* begin(first.id);
      const before = (yield* projects.list).length;
      const refused = yield* Effect.flip(
        threads.start("user", {
          place: {
            parentId: null,
            environmentIds: [env.id, (yield* environment((yield* zone).id)).id],
            zoneId,
            name: "Boats",
          },
          model: ModelId.make("demo/echo"),
          effort: null,
          message: { text: "test", attachmentIds: [] },
        }),
      );
      const seen = { env, zoneId, first, second, inside, refused, added: (yield* projects.list).length - before };
      const boats = { name: "Boats", isNamed: true, zoneId: seen.zoneId, environmentIds: [seen.env.id] };
      expect(seen.first).toMatchObject({ ...boats, parentId: null });
      expect(seen.second).toMatchObject({ ...boats, parentId: null });
      expect(seen.second.id).not.toBe(seen.first.id);
      expect(seen.inside).toMatchObject({ ...boats, parentId: seen.first.id });
      // Nothing is left of one that could not begin.
      expect([seen.refused._tag, seen.added]).toEqual(["Rejected", 0]);
    }),
  );

  it.effect("is called as its first thread until somebody names it", () =>
    Effect.gen(function* () {
      const [projects, threads] = [yield* Projects, yield* Threads];
      const { id, projectId } = yield* unasked();
      const name = Effect.map(projects.get(projectId), (project) => project.name);
      const first = yield* name;
      yield* threads.update(id, { title: "Second" });
      const second = yield* name;
      yield* projects.update(projectId, { name: "Mine" });
      yield* threads.update(id, { title: "Third" });
      const mine = yield* name;
      yield* projects.update(projectId, { name: null });
      const names = [first, second, mine, yield* name];
      expect(names).toEqual(["test", "Second", "Mine", "Third"]);
    }),
  );

  // Of a transaction that fails, a store in memory keeps what it was given.
  it.effect("leaves nothing of what was refused, nor of a move that was only tried", () =>
    Effect.gen(function* () {
      const projects = yield* Projects;
      const [mine, theirs] = [yield* zone, yield* zone];
      const top = yield* parent("top", {}, { zoneId: mine.id });
      const beside = yield* parent("beside", {}, { zoneId: mine.id });
      const inside = yield* parent("inside", {}, { parentId: top.id });
      const env = yield* environment(theirs.id);
      const before = yield* projects.list;
      yield* Effect.flip(projects.equip(inside.id, { attach: [env.id] }));
      yield* Effect.flip(projects.move(top.id, inside.id, "Boats"));
      const { problem } = yield* previewMove(inside.id, beside.id);
      expect(problem).toBeNull();
      expect(yield* projects.list).toEqual(before);
    }),
  );
});

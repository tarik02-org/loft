// @module-tag database
import { query } from "@loft/database/statements";
import { now } from "@loft/database/time";
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import type { UsageByModel } from "@loft/domain/Engine";
import { ModelId } from "@loft/domain/Model";
import { ProjectId } from "@loft/domain/Project";
import { projectOf } from "@loft/domain/testing/threads";
import { ThreadId } from "@loft/domain/Thread";
import * as JsonText from "@loft/utils/JsonText";
import { Projects } from "@loft/plugin/server/Projects";
import { Spending } from "@loft/plugin/server/Spending";
import { expect, layer } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Statement from "effect/sql/Statement";
import * as TestClock from "effect/testing/TestClock";

import { SpentRpcs } from "../src/SpentRpcs.ts";
import type { DaySpent } from "../src/SpentRpcs.ts";
import { migrations } from "../src/server/migrations.ts";
import { Sums, SumsLive } from "../src/server/Sums.ts";

const newProject = () => ProjectId.make(crypto.randomUUID());
const [AROUND, INSIDE, ALONE] = [newProject(), newProject(), newProject()];

/** The tables of the plugin, and what threads have used, as Loft tells it. */
const Tables = Layer.effectDiscard(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE threads (id uuid PRIMARY KEY)`;
    yield* sql`
      CREATE TABLE turns (
        thread_id uuid REFERENCES threads ON DELETE CASCADE, project_id uuid, at timestamptz, used jsonb
      )
    `;
    yield* sql`CREATE SCHEMA plugin_usage`;
    yield* migrations["0001_Tables"];
  }),
);
const Told = Layer.unwrap(
  Effect.map(SqlClient.SqlClient, (sql) =>
    Layer.mergeAll(
      Layer.mock(Spending, { ofThreads: sql`(SELECT * FROM turns)` }),
      Layer.mock(Projects, {
        list: Effect.succeed([projectOf(AROUND), projectOf(INSIDE, { parentId: AROUND }), projectOf(ALONE)]),
      }),
    ),
  ),
);
const Counting = SumsLive.pipe(Layer.provide(Told), Layer.provideMerge(Tables), Layer.provideMerge(DatabaseTest));

const canBeAsked = Schema.is(SpentRpcs.requests.get("days")?.payloadSchema ?? Schema.Never);

let names = 0;
/** So that no test sees what another one spends. */
const newModel = () => ModelId.make(`pier/model-${(names += 1)}`);
const used = (model: ModelId, input: number, cost: number | null): UsageByModel => ({
  [model]: { input, output: 0, cacheRead: 0, cacheWrite: 0, cost },
});
const spentOn = Effect.fnUntraced(function* (model: ModelId, days = 2, timeZone = "UTC") {
  const all = yield* (yield* Sums).days(days, timeZone);
  return all.filter((one) => one.model === model);
});
const newThread = Effect.gen(function* () {
  const id = ThreadId.make(crypto.randomUUID());
  const sql = yield* SqlClient.SqlClient;
  yield* query(sql`INSERT INTO threads (id) VALUES (${id})`);
  return id;
});
/**
 * So many tokens, used at that time, where the clock stays. It needs a clock of the test's own: on that of the database,
 * the connections would first do all that they do in the 56 years from 1970.
 */
const usedAt = Effect.fnUntraced(function* (model: ModelId, time: string, input: number) {
  yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe(time)));
  yield* (yield* Sums).used({ threadId: null, projectId: null, models: used(model, input, 1) });
});
const byDay = (spent: ReadonlyArray<DaySpent>) => Object.fromEntries(spent.map(({ day, input }) => [day, input]));
/** A turn that ended so many hours ago. */
const turn = Effect.fnUntraced(function* (threadId: ThreadId, hoursAgo: number, models: UsageByModel) {
  const sql = yield* SqlClient.SqlClient;
  yield* query(sql`
    INSERT INTO turns VALUES (
      ${threadId}, ${ALONE}, ${yield* now} - make_interval(hours => ${hoursAgo}), ${JsonText.of(models)}::text::jsonb
    )
  `);
});

layer(Counting)("what was spent", (it) => {
  it.effect("is told by project and model, and of a project by itself as of none", () =>
    Effect.gen(function* () {
      const { used: add } = yield* Sums;
      const model = newModel();
      yield* Effect.forEach([AROUND, INSIDE, INSIDE, ALONE, newProject(), null], (projectId) =>
        add({ threadId: null, projectId, models: used(model, 10, 0.5) }),
      );
      const all = yield* spentOn(model);
      expect(all).toHaveLength(3);
      expect(Object.fromEntries(all.map(({ projectId, input, cost }) => [projectId, [input, cost]]))).toEqual({
        [AROUND]: [10, 0.5],
        [INSIDE]: [20, 1],
        // Also of one that is gone.
        null: [30, 1.5],
      });
    }),
  );

  it.effect("has the tokens whose price nobody knows beside the cost of the others", () =>
    Effect.gen(function* () {
      const { used: add } = yield* Sums;
      const model = newModel();
      const at = { threadId: null, projectId: null };
      yield* add({ ...at, models: used(model, 10, null) });
      const unknown = yield* spentOn(model);
      yield* add({ ...at, models: used(model, 5, 2) });
      yield* add({ ...at, models: used(model, 7, null) });
      expect(unknown).toMatchObject([{ input: 10, cost: null, unpriced: 10 }]);
      expect(yield* spentOn(model)).toMatchObject([{ input: 22, cost: 2, unpriced: 17 }]);
    }),
  );

  it.effect("is of the day that it was in the time zone of whoever asks", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const model = newModel();
      yield* (yield* Sums).used({ threadId: null, projectId: null, models: used(model, 1, 1) });
      // Late in the evening in London, and in Kyiv two hours later: yesterday for one of them.
      yield* sql`
        UPDATE plugin_usage.by_quarter
        SET quarter = date_trunc('day', ${yield* now} AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' - interval '1 hour'
        WHERE model = ${model}
      `;
      const [london] = yield* spentOn(model);
      const [kyiv] = yield* spentOn(model, 2, "Europe/Kyiv");
      const next = new Date(Date.parse(london?.day ?? "") + 86_400_000).toISOString().slice(0, 10);
      expect(kyiv?.day).toBe(next);
      expect(yield* spentOn(model, 1)).toEqual([]);
    }),
  );

  it.effect("goes to what a deleted project was inside of, beside what that has spent itself", () =>
    Effect.gen(function* () {
      const { passedOn, used: add } = yield* Sums;
      const model = newModel();
      const gone = [newProject(), newProject()];
      yield* Effect.forEach([AROUND, ...gone], (projectId) =>
        add({ threadId: null, projectId, models: used(model, 10, 1) }),
      );
      yield* passedOn(gone, AROUND);
      expect(yield* spentOn(model)).toMatchObject([{ projectId: AROUND, input: 30, cost: 3 }]);
      yield* passedOn([AROUND], null);
      expect(yield* spentOn(model)).toMatchObject([{ projectId: null, input: 30, cost: 3 }]);
    }),
  );

  it.effect("has what threads used while nobody counted, once, by when that was", () =>
    Effect.gen(function* () {
      const { catchUp, used: add } = yield* Sums;
      const model = newModel();
      const [known, unknown] = [yield* newThread, yield* newThread];
      // Of these 150, 120 were counted: what is missing is of the last turn.
      yield* add({ threadId: known, projectId: ALONE, models: used(model, 120, 1.5) });
      yield* turn(known, 48, used(model, 100, 1));
      yield* turn(known, 0, used(model, 50, 2));
      yield* turn(unknown, 48, used(model, 7, null));
      yield* catchUp;
      yield* catchUp;
      const all = yield* spentOn(model, 9);
      expect(all.map(({ input, unpriced }) => [input, unpriced])).toEqual([
        [7, 7],
        [150, 0],
      ]);
      expect(all[1]?.cost).toBeCloseTo(1.5 + (2 * 30) / 50);
      // What comes from now on is not counted again by the next one.
      yield* turn(known, 0, used(model, 5, 1));
      yield* add({ threadId: known, projectId: ALONE, models: used(model, 5, 1) });
      yield* catchUp;
      expect((yield* spentOn(model, 1))[0]?.input).toBe(155);
    }),
  );

  it.effect("has that once where two servers start at the same moment", () =>
    Effect.gen(function* () {
      const { catchUp } = yield* Sums;
      const model = newModel();
      // They are not always in each other's way.
      const rounds = Array.from({ length: 8 }, (_, round) => round);
      yield* Effect.forEach(rounds, () =>
        Effect.gen(function* () {
          yield* turn(yield* newThread, 0, used(model, 10, 1));
          yield* Effect.all([catchUp, catchUp, catchUp], { concurrency: "unbounded" });
        }),
      );
      expect(yield* spentOn(model)).toMatchObject([{ input: 80, cost: 8 }]);
    }),
  );

  it.effect("stays when its thread is deleted", () =>
    Effect.gen(function* () {
      const { catchUp, used: add } = yield* Sums;
      const sql = yield* SqlClient.SqlClient;
      const model = newModel();
      const threadId = yield* newThread;
      yield* add({ threadId, projectId: ALONE, models: used(model, 10, 1) });
      yield* sql`DELETE FROM threads WHERE id = ${threadId}`;
      yield* catchUp;
      expect(yield* spentOn(model)).toMatchObject([{ input: 10, cost: 1 }]);
    }),
  );
});

layer(Counting)("the days of a time zone", (it) => {
  // One name is that of today, the other one an old name of the same: browsers still say it.
  const NAMES = ["Europe/Kyiv", "Europe/Kiev"];

  it.effect.each(NAMES)("are 23 hours long where the clocks go forward, in %s", (zone) =>
    Effect.gen(function* () {
      const model = newModel();
      yield* usedAt(model, "2026-03-28T21:45:00Z", 1);
      yield* usedAt(model, "2026-03-28T22:00:00Z", 2);
      yield* usedAt(model, "2026-03-29T20:45:00Z", 4);
      yield* usedAt(model, "2026-03-29T21:00:00Z", 8);
      expect(byDay(yield* spentOn(model, 3, zone))).toEqual({ "2026-03-28": 1, "2026-03-29": 6, "2026-03-30": 8 });
      expect(byDay(yield* spentOn(model, 2, zone))).toEqual({ "2026-03-29": 6, "2026-03-30": 8 });
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect.each(NAMES)("are 25 hours long where the clocks go back, in %s", (zone) =>
    Effect.gen(function* () {
      const model = newModel();
      yield* usedAt(model, "2026-10-24T20:45:00Z", 1);
      yield* usedAt(model, "2026-10-24T21:00:00Z", 2);
      yield* usedAt(model, "2026-10-25T21:45:00Z", 4);
      yield* usedAt(model, "2026-10-25T22:00:00Z", 8);
      expect(byDay(yield* spentOn(model, 3, zone))).toEqual({ "2026-10-24": 1, "2026-10-25": 6, "2026-10-26": 8 });
      expect(byDay(yield* spentOn(model, 2, zone))).toEqual({ "2026-10-25": 6, "2026-10-26": 8 });
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("are not left to the database, which may not know the name", () =>
    Effect.gen(function* () {
      const said: Array<string> = [];
      yield* spentOn(newModel(), 30, "Europe/Kiev").pipe(
        Effect.provideService(Statement.CurrentTransformer, (statement) =>
          Effect.sync(() => {
            said.push(JSON.stringify(statement.compile()));
            return statement;
          }),
        ),
      );
      expect(said).not.toEqual([]);
      expect(said.join("\n")).not.toMatch(/time zone|europe/i);
    }),
  );

  it.effect("are those of UTC where nobody knows the name", () =>
    Effect.gen(function* () {
      const model = newModel();
      yield* usedAt(model, "2026-12-28T23:45:00Z", 1);
      yield* usedAt(model, "2026-12-29T00:00:00Z", 2);
      const asked = { days: 2, timeZone: "Nowhere/Else" };
      expect(canBeAsked(asked)).toBe(true);
      expect(byDay(yield* spentOn(model, asked.days, asked.timeZone))).toEqual({ "2026-12-28": 1, "2026-12-29": 2 });
    }).pipe(Effect.provide(TestClock.layer())),
  );
});

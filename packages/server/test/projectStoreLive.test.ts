// @module-tag database
import { rows } from "@loft/database/Store";
import { inserted, query } from "@loft/database/statements";
import { now } from "@loft/database/time";
import { OWN_STORE } from "@loft/domain/Credential";
import { EnvironmentId } from "@loft/domain/Environment";
import { InstanceRef, kindOf, nameOf } from "@loft/domain/Equipment";
import type { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import { ZoneId } from "@loft/domain/Zone";
import { onlyIn } from "@loft/domain/Zones";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { InstanceNames } from "../src/catalog/InstanceNames.ts";
import { InstanceNamesLive } from "../src/catalog/InstanceNamesLive.ts";
import { ProjectStore } from "../src/projects/ProjectStore.ts";
import { ProjectStoreLive } from "../src/projects/ProjectStoreLive.ts";
import { newRef, ProjectGround, projectStoreContract } from "./support/contracts/projectStore.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";

const thing = (ref: string) => ({ _tag: "Equipment", ref });
const zoneRows = rows(Schema.Struct({ id: ZoneId }));
const environmentRows = rows(Schema.Struct({ id: EnvironmentId, name: Schema.String }));
const threadRows = rows(Schema.Struct({ id: ThreadId }));

const Ground = Layer.effect(
  ProjectGround,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const environment = Effect.fnUntraced(function* (zoneIds: ReadonlyArray<ZoneId>) {
      const made = yield* sql`
        INSERT INTO environments (name, target) VALUES (${`env-${crypto.randomUUID()}`}, '{"_tag":"Local"}')
        RETURNING id::text, name
      `.pipe(environmentRows, inserted);
      yield* Effect.forEach(
        zoneIds,
        (id) => sql`INSERT INTO environment_zones (environment_id, zone_id) VALUES (${made.id}, ${id})`,
      );
      return { ...made, zones: onlyIn(...zoneIds) };
    }, query);
    return {
      zone: Effect.suspend(() =>
        Effect.flatMap(
          now,
          (time) =>
            sql`INSERT INTO zones (name, created_at) VALUES (${crypto.randomUUID()}, ${time}) RETURNING id::text`,
        ),
      ).pipe(
        zoneRows,
        inserted,
        Effect.map(({ id }) => id),
        query,
      ),
      environment: (...zoneIds) => environment(zoneIds),
      sandbox: Effect.fnUntraced(function* (projectId: ProjectId, ...zoneIds: ReadonlyArray<ZoneId>) {
        const time = yield* now;
        const made = yield* environment(zoneIds);
        yield* query(sql`
          INSERT INTO machines (environment_id, spec, from_template, project_id, kept, since, last_active_at, created_at) VALUES (${made.id}, '{}', '{}', ${projectId}, false, ${time}, ${time}, ${time})
        `);
        return made;
      }),
      pass: (hours) => TestClock.adjust(`${hours} hours`),
      thread: (projectId, { title = "Thread", parentId = null, startedBy = null, isWorking = false } = {}) =>
        Effect.flatMap(now, (time) =>
          sql`
            INSERT INTO threads (project_id, title, model, state, parent_id, parent_call_id, started_by, started_call_id, created_at, updated_at)
            VALUES (${projectId}, ${title}, 'demo/echo', ${isWorking ? "running" : "idle"},
              ${parentId}, ${parentId === null ? null : crypto.randomUUID()},
              ${startedBy}, ${startedBy === null ? null : crypto.randomUUID()}, ${time}, ${time})
            RETURNING id::text
          `.pipe(
            threadRows,
            inserted,
            Effect.map(({ id }) => id),
            query,
          ),
        ),
    };
  }),
);
const Stores = Layer.provideMerge(Layer.mergeAll(ProjectStoreLive, InstanceNamesLive, Ground), MigratedDatabase);

projectStoreContract(Stores);

/** One in a zone of its own. */
const add = Effect.fnUntraced(function* (parentId: ProjectId | null, name: string) {
  const zoneId = yield* (yield* ProjectGround).zone;
  return yield* (yield* ProjectStore).add({ parentId, zoneId, name });
});

layer(Stores)("the tables of projects", (it) => {
  it.effect("leave one out that cannot be read, and say so to who goes by all that is there", () =>
    Effect.gen(function* () {
      const [store, sql] = [yield* ProjectStore, yield* SqlClient.SqlClient];
      const [good, bad] = [yield* add(null, "Good"), yield* add(null, "Bad")];
      yield* sql`UPDATE projects SET settings = '{"settleAfterDays": "soon"}' WHERE id = ${bad}`;
      const listed = (yield* store.list).map(({ id }) => id).filter((id) => id === good || id === bad);
      const whole = yield* Effect.exit(store.whole);
      yield* store.remove([bad]);
      expect(listed).toEqual([good]);
      expect(Exit.isSuccess(whole)).toBe(false);
    }),
  );

  it.effect("do not settle one that waits for an answer, unless nobody waits for that", () =>
    Effect.gen(function* () {
      const time = yield* now;
      const [store, ground, sql] = [yield* ProjectStore, yield* ProjectGround, yield* SqlClient.SqlClient];
      const top = yield* add(null, "Top");
      const [waits, offers] = [yield* add(top, "Waits"), yield* add(top, "Offers")];
      for (const [id, ask] of [
        [waits, "{}"],
        [offers, '{"isAwaited": false}'],
      ] as const) {
        const thread = yield* ground.thread(id);
        yield* sql`INSERT INTO requests (thread_id, call_id, key, ask, created_at) VALUES (${thread}, 'c', 'k', ${ask}::text::jsonb, ${time})`;
      }
      yield* store.settle(top, true);
      expect(new Set(yield* store.settledIn(top))).toEqual(new Set([top, offers]));
    }),
  );

  it.effect("forget what the credentials of its threads were used for, and of no others", () =>
    Effect.gen(function* () {
      const time = yield* now;
      const [store, ground, sql] = [yield* ProjectStore, yield* ProjectGround, yield* SqlClient.SqlClient];
      const [gone, stays] = [yield* add(null, "Gone"), yield* add(null, "Stays")];
      const names = [gone, stays].map((id) => `own-${id}`);
      for (const [at, id] of [gone, stays].entries()) {
        const thread = yield* ground.thread(id);
        yield* sql`INSERT INTO credentials (name, kind, description, sealed, thread_id, created_at) VALUES (${names[at]}, 'secret', '', '', ${thread}, ${time})`;
        yield* sql`INSERT INTO credential_uses (secret, by, place, first_at, last_at) VALUES (${`${OWN_STORE}/${names[at]}`}, 'agent', '', ${time}, ${time})`;
      }
      yield* store.forgetUsesOfOwn([gone]);
      const left =
        yield* sql`SELECT secret FROM credential_uses WHERE secret = ANY(${names.map((name) => `${OWN_STORE}/${name}`)}::text[])`;
      expect(left).toEqual([{ secret: `${OWN_STORE}/${names[1]}` }]);
    }),
  );

  it.effect("take a policy along that is only for them: by their name, and for good", () =>
    Effect.gen(function* () {
      const [store, sql] = [yield* ProjectStore, yield* SqlClient.SqlClient];
      const [first, second] = [newRef(), newRef()];
      const [gone, stays] = [yield* add(null, first), yield* add(null, second)];
      const policy = (name: string, ...ids: ReadonlyArray<ProjectId | null>) =>
        Effect.gen(function* () {
          const [made] =
            yield* sql`INSERT INTO policies (name, lines, is_level) VALUES (${name}, '[]', false) RETURNING id`;
          yield* Effect.forEach(
            ids,
            (id) => sql`INSERT INTO policy_places (policy_id, project_id) VALUES (${made?.["id"]}, ${id})`,
          );
        });
      const own = newRef();
      yield* policy(first, gone);
      yield* policy(`${own} by hand`, gone);
      yield* policy(`${own} shared`, gone, stays);
      yield* policy(`${own} everywhere`, null);
      yield* policy(second, stays, gone);
      const names = Effect.map(
        sql`SELECT name FROM policies WHERE name = ANY(${[first, second, `new ${first}`, `new ${second}`]}::text[]) OR name LIKE ${`${own}%`} ORDER BY name`,
        (found) => new Set(found.map(({ name }) => name)),
      );
      yield* store.setName(gone, `new ${first}`);
      yield* store.setName(stays, `new ${second}`);
      const kept = [`${own} by hand`, `${own} everywhere`, `${own} shared`, second];
      expect(yield* names).toEqual(new Set([...kept, `new ${first}`]));
      // Another one has the name.
      yield* store.setName(gone, second);
      expect(yield* names).toEqual(new Set([...kept, `new ${first}`]));
      yield* store.remove([gone]);
      expect(yield* names).toEqual(new Set([`${own} everywhere`, `${own} shared`, second]));
      yield* store.remove([stays]);
      expect(yield* names).toEqual(new Set([`${own} everywhere`]));
    }),
  );

  it.effect("have policies, and what people said by hand, go on with an instance under its new name", () =>
    Effect.gen(function* () {
      const [names, sql] = [yield* InstanceNames, yield* SqlClient.SqlClient];
      const [old, next] = [newRef(), newRef()];
      const lines = (ref: string) => [
        { thing: thing(ref), word: "never" },
        { thing: { _tag: "Everything" }, word: "ask" },
      ];
      yield* sql`
        INSERT INTO policies (name, lines, is_level) VALUES (${old}, ${JSON.stringify(lines(old))}::text::jsonb, false)
      `;
      yield* sql`INSERT INTO said_by_hand (thing, word, said_at) VALUES (${JSON.stringify(thing(old))}::text::jsonb, 'never', ${yield* now})`;
      yield* names.rename(old, next);
      const [policy] = yield* sql`SELECT lines FROM policies WHERE name = ${old}`;
      const said = sql`SELECT word FROM said_by_hand WHERE thing->>'ref' = ${next}`;
      const before = yield* said;
      yield* names.forget(next);
      expect(policy).toEqual({ lines: lines(next) });
      expect(before).toEqual([{ word: "never" }]);
      expect(yield* said).toEqual([]);
    }),
  );

  it.effect("forget what people said of all that is in an instance, and nothing of one whose name begins so", () =>
    Effect.gen(function* () {
      const [names, sql] = [yield* InstanceNames, yield* SqlClient.SqlClient];
      const [gone, time] = [newRef(), yield* now];
      const name = nameOf(gone);
      const say = (more: object) =>
        sql`INSERT INTO said_by_hand (thing, word, said_at) VALUES (${JSON.stringify({ _tag: "Tool", tool: `${kindOf(gone)}/restart`, ...more })}::text::jsonb, 'never', ${time})`;
      yield* Effect.forEach(
        [{ group: name }, { group: `${name}/shop` }, { target: `${name}/shop/Deployment/web` }, { group: `${name}-2` }],
        say,
      );
      yield* say({ tool: "else/restart", group: name });
      yield* names.forget(gone, { hasParts: true });
      const left =
        yield* sql`SELECT thing->>'group' AS of FROM said_by_hand WHERE thing::text LIKE ${`%${name}%`} ORDER BY of`;
      expect(left).toEqual([{ of: name }, { of: `${name}-2` }]);
    }),
  );

  it.effect("keep what is said of one alone with its tools under its new name, and nothing else of that name", () =>
    Effect.gen(function* () {
      const [names, sql] = [yield* InstanceNames, yield* SqlClient.SqlClient];
      const [old, next] = [`web-${crypto.randomUUID()}`, `web-${crypto.randomUUID()}`];
      const lines = (target: string) => [
        { thing: { _tag: "Tool", tool: "ssh/run", target }, word: "never" },
        { thing: { _tag: "Tool", tool: "ssh/run", group: old }, word: "never" },
        { thing: { _tag: "Tool", tool: "ships/launch", target: old }, word: "ask" },
      ];
      yield* sql`
        INSERT INTO policies (name, lines, is_level) VALUES (${old}, ${JSON.stringify(lines(old))}::text::jsonb, false)
      `;
      const [first] = lines(old);
      yield* sql`
        INSERT INTO said_by_hand (thing, word, said_at) VALUES (${JSON.stringify(first?.thing)}::text::jsonb, 'allow', ${yield* now})
      `;
      const said = sql`SELECT word FROM said_by_hand WHERE thing->>'target' = ${next}`;
      yield* names.rename(InstanceRef.make(`ssh/${old}`), InstanceRef.make(`ssh/${next}`));
      const before = yield* said;
      // Another one may be called so later, and nobody has allowed anything there.
      yield* names.forget(InstanceRef.make(`ssh/${next}`));
      expect(yield* sql`SELECT lines FROM policies WHERE name = ${old}`).toEqual([{ lines: lines(next) }]);
      expect([before, yield* said]).toEqual([[{ word: "allow" }], []]);
    }),
  );
});

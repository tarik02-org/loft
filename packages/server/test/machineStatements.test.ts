// @module-tag database
import { now } from "@loft/database/time";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as Tracer from "effect/Tracer";
import { expect, layer } from "@effect/vitest";

import { Machines } from "../src/machines/Machines.ts";
import { environment, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { projectIn } from "./support/threads.ts";

const spans: Array<Tracer.NativeSpan> = [];
const tracer = Tracer.make({
  span: (options) => {
    const span = new Tracer.NativeSpan(options);
    spans.push(span);
    return span;
  },
});
const rootOf = (span: Tracer.AnySpan): string =>
  span._tag === "ExternalSpan" ? "elsewhere" : Option.match(span.parent, { onNone: () => span.name, onSome: rootOf });

/** How often it goes to the database. What the server does beside it has other roots. */
const tripsOf = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    spans.length = 0;
    yield* Effect.withSpan(effect, "counted", { root: true });
    return spans.filter((span) => span.attributes.has("db.query.text") && rootOf(span) === "counted").length;
  });

/** One that sleeps, in a project of its own within another. */
const sleeping = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { id: zoneId } = yield* zone;
  const { id } = yield* environment(zoneId);
  const outer = yield* projectIn(zoneId);
  const inner = yield* projectIn(zoneId, { parentId: outer.id });
  const time = yield* now;
  yield* sql`
    INSERT INTO machines (environment_id, project_id, spec, from_template, kept, state, wanted, since, last_active_at, created_at)
    SELECT ${id}, ${inner.id}, spec, spec, false, 'cold', 'cold', ${time}, ${time}, ${time}
    FROM (SELECT ${JSON.stringify(SPEC)}::text::jsonb AS spec) one
  `;
});
const SPEC = {
  provider: "nobody/here",
  image: "none",
  cpus: 1,
  memoryMb: 512,
  setup: "",
  folders: ["~/work"],
  retention: {},
};

layer(LoftTest({ tracer }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("asks as often for many sandboxes as for two", () =>
    Effect.gen(function* () {
      const machines = yield* Machines;
      const trips = Effect.all([tripsOf(machines.list), tripsOf(machines.look)]);
      yield* Effect.repeat(sleeping, { times: 1 });
      const ofTwo = yield* trips;
      yield* Effect.repeat(sleeping, { times: 7 });
      const ofMany = yield* trips;
      expect(yield* machines.list).toHaveLength(10);
      expect(ofMany).toEqual(ofTwo);
    }),
  );
});

// @module-tag database
import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, layer } from "@effect/vitest";

import { Requests } from "../src/access/Requests.ts";
import { Catalog } from "../src/catalog/Catalog.ts";
import { Threads } from "../src/threads/Threads.ts";
import { linkedComputer } from "./support/fakes/linkedComputer.ts";
import { askedBy, environment, say, settled, start, thread, zone } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart } from "./support/loft/loftTest.ts";
import { call, resultOf } from "./support/plain.ts";
import { lastPosition } from "./support/threads.ts";

const lastOf = Effect.fnUntraced(function* (id: Thread.ThreadId) {
  return yield* lastPosition(id);
});
/** Its agent is to ask before it does anything on a whole computer. */
const careful = Effect.fnUntraced(function* (...given: Parameters<typeof thread>) {
  const { id } = yield* thread(...given);
  yield* (yield* Threads).update(id, { level: "colleague" });
  return id;
});
const questionsOf = Effect.fnUntraced(function* (id: Thread.ThreadId) {
  return yield* (yield* Requests).ofThread(id);
});

layer(LoftThatStops(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("asks nobody about a call at an environment that is turned off, and has it fail with that reason", () =>
    Effect.gen(function* () {
      const made = yield* onServer(
        Effect.gen(function* () {
          const { id: zoneId } = yield* zone;
          const env = yield* environment(zoneId);
          const [id, other] = [yield* careful([env]), yield* careful()];
          const position = yield* lastOf(id);
          yield* start(id, call("bash", { at: env.name, command: "true" }));
          const asked = yield* askedBy(id);
          return { id, other, name: env.name, position, asked };
        }),
      );
      yield* restart({ variables: { LOFT_LOCAL_ENVIRONMENT: "false" } });
      const seen = yield* onServer(
        Effect.gen(function* () {
          const { id, other, name } = made;
          // It was asked about before, and is over now.
          const waited = resultOf(yield* settled(id, made.position));
          const command = { at: name, command: "true" };
          const file = { from: { at: "workspace", path: "a" }, to: { at: name, path: "/tmp/a" } };
          const script = `return await tools.bash(${JSON.stringify(command)});`;
          const results = yield* Effect.forEach(
            [call("bash", command), call("copy", file), call("codemode", { code: script })],
            (text) => Effect.map(say(id, text), resultOf),
          );
          const brought = resultOf(yield* say(other, call("equip", { what: `env/${name}`, why: "To look" })));
          return { waited, results, brought, questions: [...(yield* questionsOf(id)), ...(yield* questionsOf(other))] };
        }),
      );
      expect(made.asked).toHaveLength(1);
      for (const result of [seen.waited, ...seen.results]) {
        expect(result).toMatchObject({ isError: true, text: expect.stringContaining("it is turned off") });
      }
      expect(seen.brought).toMatchObject({ isError: true, text: expect.stringContaining("There is no") });
      expect(seen.questions).toEqual([]);
    }),
  );

  it.effect("asks nobody about a call at a computer that is away", () =>
    onServer(
      Effect.gen(function* () {
        const { id: zoneId } = yield* zone;
        const { environment: computer, hangUp } = yield* linkedComputer("laptop");
        const sql = yield* SqlClient.SqlClient;
        yield* sql`
          INSERT INTO environment_zones (environment_id, zone_id)
          VALUES (${computer.id}::text::uuid, ${zoneId}::text::uuid)
        `;
        yield* hangUp;
        const id = yield* careful([yield* (yield* Catalog).environment(computer.id)]);
        const result = resultOf(yield* say(id, call("bash", { at: computer.name, command: "true" })));
        const questions = yield* questionsOf(id);
        expect(result).toMatchObject({ isError: true, text: expect.stringContaining("laptop") });
        expect(questions).toEqual([]);
      }),
    ),
  );
});

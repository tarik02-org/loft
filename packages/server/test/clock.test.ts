// @module-tag database
import { clockPlugin } from "@loft/plugin-clock/server/plugin";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, layer } from "@effect/vitest";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Threads } from "../src/threads/Threads.ts";
import { say, settled, thread } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { texts } from "./support/plain.ts";
import { lastPosition } from "./support/threads.ts";

/** How often an agent was told of three hours: this model answers with all that it has. */
const heard = (items: Parameters<typeof texts>[0]) =>
  (texts(items).at(-1) ?? "").split("3 hours passed since your last turn. It is ").length - 1;

// What is said, and when, is in `passed.test.ts` of the plugin. Here an agent hears it with whatever wakes it.
layer(LoftTest({ plugins: [clockPlugin] }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("tells an agent after a break how long it was, also with a message of an automation, and once", () =>
    Effect.gen(function* () {
      const { id } = yield* thread();
      const sql = yield* SqlClient.SqlClient;
      const pause = sql`
        UPDATE items SET created_at = created_at - interval '190 minutes'
        WHERE branch_id IN (SELECT id FROM branches WHERE thread_id = ${id})
      `;
      const before = heard(yield* say(id, "?"));
      yield* pause;
      const first = heard(yield* say(id, "?"));
      const again = heard(yield* say(id, "?"));
      yield* pause;
      const threads = yield* Threads;
      const position = yield* lastPosition(id);
      yield* threads.enqueue(id, { source: "automation", text: "?", ceiling: null });
      yield* (yield* AgentRunner).wake(id);
      yield* settled(id, position);
      const woken = heard(yield* say(id, "?"));
      expect([before, first, again, woken]).toEqual([0, 1, 1, 2]);
    }),
  );
});

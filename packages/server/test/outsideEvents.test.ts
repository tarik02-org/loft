// @module-tag database
import { now } from "@loft/database/time";
import type { Reach } from "@loft/domain/Auth";
import type { JsonObject } from "@loft/mcp/McpContent";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type { ThreadId } from "@loft/domain/Thread";
import { expect, layer } from "@effect/vitest";
import { waitUntil } from "@loft/domain/testing/waiting";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Threads } from "../src/threads/Threads.ts";
import { EndedTurnStoreLive } from "../src/outside/EndedTurnStoreLive.ts";
import { makeOutsideEvents } from "../src/outside/outsideEvents.ts";
import { say, thread } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { accessWith } from "./support/kits/outsideAccess.ts";
import { itemsOf } from "./support/threads.ts";

/** What has a time is told a second later: `LAG`. Waits until all is told that these threads have ended. */
const endsPast = Effect.fnUntraced(function* (...ids: ReadonlyArray<ThreadId>) {
  const sql = yield* SqlClient.SqlClient;
  yield* now.pipe(
    Effect.flatMap(
      (time) => sql<{ isPast: boolean }>`
        SELECT bool_and(u.ended_at < ${time} - interval '1 second') AS "isPast"
        FROM turns u JOIN branches b ON b.id = u.branch_id WHERE b.thread_id::text = ANY(${ids}::text[])
      `,
    ),
    waitUntil("the turns to be a second old", ([found]) => found?.isPast === true),
  );
});
/** What a program that reaches one project is told of an event after a place. */
const listening = Effect.fnUntraced(function* (reach: Reach) {
  const who = yield* accessWith([{ level: "read", reach }]);
  const events = yield* makeOutsideEvents().pipe(Effect.provide(EndedTurnStoreLive));
  return (name: string, input: JsonObject, cursor: string | null, most: number) =>
    events.find((one) => one.name === name)?.since(who, input, cursor, most) ??
    Effect.die(new Error("There is no such event"));
});

// All else is in `outsideEventsTold.test.ts`, without a server. Versions of a thread are its history's, and take an agent.
layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("tells with the end of a turn what was answered there, also once the thread shows another version", () =>
    Effect.gen(function* () {
      const threads = yield* Threads;
      const mine = yield* thread();
      const since = yield* listening({ _tag: "Projects", projectIds: [mine.projectId] });
      const { cursor } = yield* since("thread.ended", {}, null, 10);
      yield* say(mine.id, "lemons");
      yield* endsPast(mine.id);
      const before = yield* since("thread.ended", {}, cursor, 10);
      const [said] = yield* itemsOf(mine.id);
      const edited = yield* Effect.fromNullishOr(said);
      yield* threads.edit(mine.id, { position: edited.position, message: { text: "limes", attachmentIds: [] } });
      yield* (yield* AgentRunner).wake(mine.id);
      yield* since("thread.ended", {}, cursor, 10).pipe(waitUntil("both ends", ({ events }) => events.length === 2));
      const seen = { before, after: yield* since("thread.ended", {}, cursor, 10) };

      const [first, second] = seen.after.events.map(({ data }) => data);
      expect(first).toEqual(seen.before.events[0]?.data);
      expect(second).not.toEqual(first);
    }),
  );
});

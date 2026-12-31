// @module-tag database
import type { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { Threads } from "../src/threads/Threads.ts";
import { environment, start, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { linesIn } from "./support/plain.ts";

const isClosed = (id: ThreadId) =>
  Effect.flatMap(Threads, ({ get }) => Effect.map(get(id), ({ closedAt }) => closedAt !== null));
const settle = (id: ThreadId) => Effect.flatMap(Threads, ({ update }) => update(id, { settled: true }));

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("goes on working when it is settled, and opens when somebody says so", () =>
    Effect.gen(function* () {
      const env = yield* environment((yield* zone).id);
      const { id } = yield* thread([env]);
      yield* start(id, `$ for i in 1 2 3 4 5 6; do echo on >> ${env.cwd}/log; sleep 0.1; done`);
      yield* linesIn(`${env.cwd}/log`, 1);
      yield* settle(id);
      const lines = yield* linesIn(`${env.cwd}/log`, 6);
      const closed = yield* isClosed(id);
      yield* (yield* Threads).update(id, { settled: false });
      const seen = { lines, closed, open: !(yield* isClosed(id)) };
      expect(seen).toEqual({ lines: 6, closed: true, open: true });
    }),
  );
});

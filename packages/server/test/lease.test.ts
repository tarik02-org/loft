// @module-tag database
import { databaseNow } from "@loft/database/time";
import { passing, waitUntil } from "@loft/domain/testing/waiting";
import type { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, layer } from "@effect/vitest";

import { acquireLease, heldElsewhere } from "../src/agent/threadLease.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";
import { threadRow } from "./support/loft/threadRow.ts";

const newThread = Effect.flatMap(SqlClient.SqlClient, threadRow);
const newHolder = () => crypto.randomUUID();
const expire = (id: ThreadId) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`UPDATE thread_leases SET expires_at = ${databaseNow} - interval '1 second' WHERE thread_id = ${id}`,
  );
/** It has expired, and whoever has it does not renew it any more, as the clock of the test stands still from here on. */
const expired = Effect.fnUntraced(function* (id: ThreadId) {
  const renewed = Effect.andThen(
    expire(id),
    heldElsewhere(id, newHolder()).pipe(
      passing("10 seconds"),
      waitUntil("the lease to be renewed", (left) => left !== undefined),
    ),
  );
  // The first time may be the one with which it begins.
  yield* renewed;
  yield* renewed;
  yield* expire(id);
});

layer(MigratedDatabase)("the lease of a thread", (it) => {
  it.effect("is refused at once while another server has the thread, and there for whoever comes after that", () =>
    Effect.gen(function* () {
      const id = yield* newThread;
      const [one, other] = [newHolder(), newHolder()];
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* acquireLease(id, one);
          expect(yield* Effect.scoped(Effect.flip(acquireLease(id, other)))).toMatchObject({ _tag: "LeaseLost" });
          expect(yield* heldElsewhere(id, other)).toBeGreaterThan(0);
          expect(yield* heldElsewhere(id, one)).toBeUndefined();
        }),
      );
      // It is given back with the scope.
      expect(yield* heldElsewhere(id, other)).toBeUndefined();
      yield* Effect.scoped(Effect.andThen(acquireLease(id, other), heldElsewhere(id, one))).pipe(
        Effect.map((left) => {
          expect(left).toBeGreaterThan(0);
        }),
      );
    }),
  );

  it.effect("lets nobody write any more whose thread another server has taken over", () =>
    Effect.gen(function* () {
      const id = yield* newThread;
      const [one, other] = [newHolder(), newHolder()];
      const mine = yield* acquireLease(id, one);
      yield* mine.check;
      yield* expired(id);
      const theirs = yield* acquireLease(id, other);
      expect(yield* Effect.flip(mine.check)).toMatchObject({ _tag: "LeaseLost", threadId: id });
      yield* theirs.check;
    }),
  );

  it.effect("stays with who has it for as long as nobody else takes it, also when it has expired", () =>
    Effect.gen(function* () {
      const id = yield* newThread;
      const mine = yield* acquireLease(id, newHolder());
      yield* expired(id);
      yield* mine.check;
    }),
  );

  it.effect("is another one each time, also for the same server", () =>
    Effect.gen(function* () {
      const id = yield* newThread;
      const holder = newHolder();
      const before = yield* acquireLease(id, holder);
      const after = yield* acquireLease(id, holder);
      expect(yield* Effect.flip(before.check)).toMatchObject({ _tag: "LeaseLost" });
      yield* after.check;
    }),
  );
});

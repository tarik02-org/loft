import type { Happening, ThreadId } from "@loft/domain/Thread";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { canWake } from "../history/throttled.ts";
import { change, ThreadRows } from "../history/ThreadRowsTest.ts";
import type { StoredHappening } from "../history/ThreadRowsTest.ts";
import { HappeningStore } from "./HappeningStore.ts";

const nameOf = (id: ThreadId, key: string) => `${id} ${key}`;
const lengthOf = (happening: Happening | null) => (happening === null ? 0 : JSON.stringify(happening).length);

/**
 * `HappeningStore` in memory, with what tests without a database ask. Of a transaction that fails, what it was given stays.
 * It has none that nobody can read.
 */
export const HappeningStoreTest = Layer.unwrap(
  Effect.gen(function* () {
    const { threads, inbox, happenings, notes, next } = yield* ThreadRows;
    const untold = (is: (row: StoredHappening) => boolean) =>
      [...happenings.values()]
        .filter((row) => !row.isTold && is(row))
        .map(({ key, seq, subscriptionId, same, happening, ceiling }) => ({
          key,
          seq: String(seq),
          subscriptionId,
          note: subscriptionId === null ? null : (notes.get(subscriptionId) ?? null),
          same,
          happening,
          length: lengthOf(happening),
          ceiling,
        }));
    const set = (id: ThreadId, keys: ReadonlyArray<string>, to: Partial<StoredHappening>) =>
      Effect.sync(() => {
        change(
          happenings,
          (row) => row.threadId === id && keys.includes(row.key),
          () => to,
        );
      });
    const TOLD = { isTold: true, happening: null };

    return Layer.mock(HappeningStore, {
      add: Effect.fnUntraced(function* ({ threadId, key, isTold, ...row }) {
        if (!threads.has(threadId)) {
          return yield* Effect.die(new Error("There is no such thread"));
        }
        const name = nameOf(threadId, key);
        if (happenings.has(name)) {
          return false;
        }
        const wasTold = [...happenings.values()].some(
          (one) => one.threadId === threadId && one.same === row.same && one.isTold,
        );
        const at = yield* Clock.currentTimeMillis;
        happenings.set(name, { ...row, threadId, key, seq: next(), at, isTold: isTold || wasTold, isHeld: false });
        return true;
      }),
      has: (id, key) => Effect.sync(() => happenings.has(nameOf(id, key))),
      hasUntold: (id, keyStart) =>
        Effect.sync(() =>
          [...happenings.values()].some(
            ({ subscriptionId, isTold, key }) => subscriptionId === id && !isTold && key.startsWith(keyStart),
          ),
        ),
      drop: (id) =>
        Effect.sync(() => {
          const dropped = [...happenings].filter(([, { subscriptionId, isTold }]) => subscriptionId === id && !isTold);
          for (const [name] of dropped) {
            happenings.delete(name);
          }
          return dropped.filter(([, { happening }]) => happening?._tag === "Event").length;
        }),

      waiting: Effect.map(Clock.currentTimeMillis, (now) => {
        const byThread = Map.groupBy(
          [...happenings.values()].filter(({ isTold, isHeld }) => !isTold && !isHeld),
          ({ threadId }) => threadId,
        );
        const messages = [...inbox.values()].filter(
          ({ isDelivered, isThrottled, isHeld, message }) => !isDelivered && isThrottled && !isHeld && canWake(message),
        );
        return [
          ...[...byThread].map(([threadId, all]) => ({
            threadId,
            first: now - Math.min(...all.map(({ at }) => at)),
            last: now - Math.max(...all.map(({ at }) => at)),
            isMessage: false,
            isNews: all.every(({ subscriptionId, happening }) => subscriptionId !== null || happening === null),
          })),
          ...[...new Set(messages.map(({ threadId }) => threadId))].map((threadId) => ({
            threadId,
            first: 0,
            last: 0,
            isMessage: true,
            isNews: false,
          })),
        ];
      }),
      untold: (id) =>
        Effect.sync(() => ({ fitting: untold(({ threadId, isHeld }) => threadId === id && !isHeld), broken: [] })),
      setTold: (id, keys) => set(id, keys, TOLD),
    });
  }),
);

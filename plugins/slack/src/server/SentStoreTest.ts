import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { SentId, SentStore } from "./SentStore.ts";
import type { SentTo } from "./SentStore.ts";

const MINUTE = 60_000;
export type SentRow = SentTo & { readonly ts: string | null; readonly begunAt: number };

/** `SentStore` in memory, over a table that whoever tests it has. */
export const sentStoreTest = (sent: Map<SentId, SentRow>) =>
  Layer.succeed(SentStore, {
    begin: (to) =>
      Effect.map(Clock.currentTimeMillis, (begunAt) => {
        const id = SentId.make(crypto.randomUUID());
        sent.set(id, { ...to, ts: null, begunAt });
        return id;
      }),
    done: (id, ts) =>
      Effect.sync(() => {
        const one = sent.get(id);
        if (one !== undefined) {
          sent.set(id, { ...one, ts });
        }
      }),
    forget: (id) => Effect.sync(() => void sent.delete(id)),
    among: ({ teamId, channel }, times) =>
      Effect.map(Clock.currentTimeMillis, (now) => {
        const there = [...sent.values()].filter((one) => one.teamId === teamId && one.channel === channel);
        const maybe = (isOpen: boolean) => (time: string) =>
          there.some(
            ({ ts, begunAt }) =>
              ts === null && now - begunAt < MINUTE === isOpen && Math.abs(Number(time) * 1000 - begunAt) <= MINUTE,
          );
        return {
          sent: new Set(times.filter((time) => there.some(({ ts }) => ts === time) || maybe(false)(time))),
          onItsWay: new Set(times.filter(maybe(true))),
        };
      }),
  });

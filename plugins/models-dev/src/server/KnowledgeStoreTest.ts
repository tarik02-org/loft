import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { KnowledgeStore } from "./KnowledgeStore.ts";
import type { KeptDocument, Refreshing } from "./KnowledgeStore.ts";

/** What the tables have, for as long as a test keeps it. */
export interface KnowledgeRows {
  readonly documents: Map<string, KeptDocument & { readonly at: number; readonly count: number }>;
  refreshing: Omit<Refreshing, "isDue"> & { readonly nextAt: number | null };
}
export const makeKnowledgeRows = (): KnowledgeRows => ({
  documents: new Map(),
  refreshing: { isOn: true, nextAt: null, refreshedAt: null, problem: null },
});

const decodeJson = Schema.decodeSync(Schema.fromJsonString(Schema.Unknown));
const [HOUR, DAY] = [3_600_000, 86_400_000];

/** `KnowledgeStore` in memory. */
export const knowledgeStoreTest = (rows: KnowledgeRows) => {
  let count = 0;
  return Layer.succeed(KnowledgeStore, {
    readSince: (taken) =>
      Effect.sync(() =>
        Array.from(rows.documents, ([name, one]) => ({ name, one }))
          .filter(({ one }) => one.at > Date.parse(taken))
          .map(({ name, one }) => ({ name, at: `${one.at} ${one.count}` })),
      ),
    document: (name) =>
      Effect.sync(() => {
        const one = rows.documents.get(name);
        return one && { version: one.version, data: one.data };
      }),
    keep: (name, version, json) =>
      Effect.gen(function* () {
        if (json.includes("\\u0000")) {
          return yield* Effect.die(new Error("PostgreSQL has no place for a zero"));
        }
        count += 1;
        rows.documents.set(name, { version, data: decodeJson(json), at: yield* Clock.currentTimeMillis, count });
        return undefined;
      }),
    refreshing: Effect.map(Clock.currentTimeMillis, (now) => {
      const { nextAt, ...others } = rows.refreshing;
      return { ...others, isDue: nextAt === null || nextAt <= now };
    }),
    turn: (isOn) =>
      Effect.sync(() => {
        rows.refreshing = { ...rows.refreshing, isOn };
      }),
    begin: Effect.map(Clock.currentTimeMillis, (now) => {
      rows.refreshing = { ...rows.refreshing, nextAt: now + HOUR };
    }),
    end: (problem) =>
      Effect.map(Clock.currentTimeMillis, (now) => {
        const read = problem === null ? { nextAt: now + DAY, refreshedAt: new Date(now) } : {};
        rows.refreshing = { ...rows.refreshing, ...read, problem };
      }),
  });
};

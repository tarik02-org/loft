import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ProgramStore } from "./ProgramStore.ts";
import type { Most, StoredProgram } from "./ProgramStore.ts";

/** By their keys. */
export type ProgramRows = Map<string, StoredProgram>;

const UNLIMITED: Most = {
  mostCpus: null,
  mostMemoryMb: null,
  mostDiskGb: null,
  togetherAwake: null,
  togetherCpus: null,
  togetherMemoryMb: null,
  togetherDiskGb: null,
  keepsRoom: true,
  roomBelowGb: null,
  roomUntilGb: null,
};

/** `ProgramStore` over rows in memory, in the order they came. */
export const programStoreTest = (rows: ProgramRows) => {
  const keyOf = (id: string) => [...rows].find(([, program]) => program.id === id)?.[0];
  const seen = Effect.map(Clock.currentTimeMillis, (seenAt) => ({ seenAt }));
  return Layer.succeed(ProgramStore, {
    all: Effect.sync(() => [...rows.values()]),
    called: (key, said) =>
      Effect.map(seen, (now) => {
        const known = rows.get(key);
        if (known === undefined) {
          return undefined;
        }
        const program = { ...known, ...said, ...now };
        rows.set(key, program);
        return program;
      }),
    add: (key, said) =>
      Effect.flatMap(seen, (now) => {
        if (rows.has(key)) {
          return Effect.die(new Error("There is such a program already"));
        }
        const program = { id: crypto.randomUUID(), ...said, ...now, ...UNLIMITED, memoryMb: null };
        rows.set(key, program);
        return Effect.succeed(program);
      }),
    renew: (former, next) =>
      Effect.sync(() => {
        const all = [...rows];
        if (rows.has(former) && !rows.has(next)) {
          // It keeps its place among the others.
          rows.clear();
          for (const [key, program] of all) {
            rows.set(key === former ? next : key, program);
          }
        }
        return rows.has(next);
      }),
    limit: (id, most) =>
      Effect.sync(() => {
        const key = keyOf(id);
        const known = key === undefined ? undefined : rows.get(key);
        if (key === undefined || known === undefined) {
          return undefined;
        }
        const program = { ...known, ...most };
        rows.set(key, program);
        return program;
      }),
    measured: (id, memoryMb) =>
      Effect.sync(() => {
        const key = keyOf(id);
        const known = key === undefined ? undefined : rows.get(key);
        if (key !== undefined && known !== undefined) {
          rows.set(key, { ...known, memoryMb });
        }
      }),
    left: (id) =>
      Effect.map(seen, (now) => {
        const key = keyOf(id);
        const known = key === undefined ? undefined : rows.get(key);
        if (key !== undefined && known !== undefined) {
          rows.set(key, { ...known, ...now });
        }
      }),
    has: (id) => Effect.sync(() => keyOf(id) !== undefined),
    remove: (id) =>
      Effect.sync(() => {
        const key = keyOf(id);
        if (key !== undefined) {
          rows.delete(key);
        }
      }),
  });
};

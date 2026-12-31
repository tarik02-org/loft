import type { ThreadId } from "@loft/domain/Thread";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { scopeKey } from "../Memory.ts";
import type { Memory, MemoryBatch, MemoryBatchLine, MemoryId, MemoryState, MemoryStep } from "../Memory.ts";
import { MemoryStore } from "./MemoryStore.ts";
import type { NewBatch, PlacedMemory, Which } from "./MemoryStore.ts";
import { reaches } from "./reach.ts";

interface Row {
  readonly batch: MemoryBatch;
  readonly by: NewBatch["by"];
  readonly undoes: NewBatch["undoes"];
}

const lineOf = (state: MemoryState) => ({ name: state.name, scope: state.scope });
const shownStep = ({ memoryId, before, after, mergedInto }: MemoryStep): MemoryBatchLine["steps"][number] =>
  after === null
    ? { memoryId, before: lineOf(before), after, mergedInto }
    : before === null
      ? { memoryId, before, after: lineOf(after), mergedInto: null }
      : { memoryId, before: lineOf(before), after: lineOf(after), mergedInto: null };
const undoneAs = (row: Row, isUndone: boolean): Row => ({ ...row, batch: { ...row.batch, isUndone } });
const usedAt = ({ changedAt, lastReadAt }: Memory) => Math.max(changedAt, lastReadAt ?? 0);
const compare = (one: string, other: string) => (one < other ? -1 : one > other ? 1 : 0);

/**
 * `MemoryStore` in memory. It does not ask whether there are such places, and of a transaction that fails, what it was
 * given stays: but `write` does all of its steps or none.
 */
export const MemoryStoreTest = Layer.sync(MemoryStore, () => {
  let memories: ReadonlyMap<MemoryId, Memory> = new Map();
  /** The newest first. */
  let batches: ReadonlyArray<Row> = [];

  const find = ({ ids, names, reach }: Which) =>
    Effect.sync(() =>
      [...memories.values()]
        .filter(
          ({ id, name, scope }) =>
            ((ids === undefined && names === undefined) ||
              ids?.includes(id) === true ||
              names?.includes(name) === true) &&
            (reach === undefined || reaches(reach, scope)),
        )
        .toSorted(
          (one, other) =>
            Number(other.isPinned) - Number(one.isPinned) ||
            usedAt(other) - usedAt(one) ||
            compare(one.name, other.name) ||
            compare(one.id, other.id),
        ),
    );
  const change = (isIt: (memory: Memory) => boolean, changed: (memory: Memory) => Partial<Memory>) => {
    memories = new Map([...memories].map(([id, one]) => [id, isIt(one) ? { ...one, ...changed(one) } : one]));
  };
  const batchWhere = (isIt: (row: Row) => boolean) => Effect.sync(() => batches.find(isIt)?.batch);

  return MemoryStore.of({
    all: Effect.zipWith(
      find({}),
      Effect.sync(() => batches.map(({ batch }) => batch)),
      (all, made) => ({ memories: all, batches: made }),
    ),
    find,
    read: find,
    locked: find,
    called: (names) =>
      Effect.sync(() =>
        [...memories.values()]
          .filter(({ name }) => names.includes(name))
          .toSorted((one, other) => compare(one.id, other.id))
          .map(({ id, name, version, scope }) => ({ id, name, version, scope })),
      ),
    noteRead: (ids) =>
      Effect.map(Clock.currentTimeMillis, (lastReadAt) => {
        change(
          ({ id }) => ids.includes(id),
          ({ readCount }) => ({ lastReadAt, readCount: readCount + 1 }),
        );
      }),
    pin: (id, isPinned) =>
      Effect.sync(() => {
        change(
          (one) => one.id === id,
          () => ({ isPinned }),
        );
        return memories.has(id);
      }),

    write: Effect.fnUntraced(function* ({ id, message, steps, by, undoes }) {
      const now = yield* Clock.currentTimeMillis;
      const isByAgent = by !== undefined;
      const threadId: ThreadId | null = by?.threadId ?? null;
      const next = new Map(memories);
      for (const { memoryId, after } of steps) {
        const before = next.get(memoryId);
        if (after === null) {
          next.delete(memoryId);
        } else {
          const { createdAt, lastReadAt, readCount } = before ?? { createdAt: now, lastReadAt: null, readCount: 0 };
          const more = { id: memoryId, isByAgent, threadId, createdAt, changedAt: now, lastReadAt, readCount };
          next.set(memoryId, { ...after, ...more });
        }
      }
      const places = [...next.values()].map(({ scope, name }) => `${scopeKey(scope)} ${name}`);
      const isMade = isByAgent && batches.some((row) => row.by?.threadId === threadId && row.by.callId === by.callId);
      if (new Set(places).size < places.length || isMade || batches.some(({ batch }) => batch.id === id)) {
        return yield* Effect.die(new Error("There is one already"));
      }
      memories = next;
      const batch = { id, message, isByAgent, threadId, createdAt: now, isUndone: false, steps };
      const oldest = now - Duration.toMillis("90 days");
      batches = [{ batch, by, undoes }, ...batches.filter((row) => row.batch.createdAt >= oldest)];
    }),
    batch: (id) => batchWhere(({ batch }) => batch.id === id),
    batchOf: ({ threadId, callId }) => batchWhere(({ by }) => by?.threadId === threadId && by.callId === callId),
    history: (most) =>
      Effect.sync(() =>
        batches.slice(0, most).map(({ batch: { id, message, isByAgent, threadId, createdAt, isUndone, steps } }) => ({
          id,
          message,
          isByAgent,
          threadId,
          createdAt,
          isUndone,
          steps: steps.map(shownStep),
        })),
      ),
    lockBatch: (id) => Effect.sync(() => batches.find(({ batch }) => batch.id === id)?.undoes ?? null),
    setUndone: (id, isUndone) =>
      Effect.sync(() => {
        batches = batches.map((row) => (row.batch.id === id ? undoneAs(row, isUndone) : row));
      }),

    ofProjects: (ids) =>
      Effect.sync(() =>
        [
          ...Map.groupBy(
            [...memories.values()].flatMap(({ scope }) =>
              scope._tag === "Project" && ids.includes(scope.projectId) ? [scope] : [],
            ),
            scopeKey,
          ).values(),
        ].flatMap((scopes) =>
          scopes.slice(0, 1).map(({ projectId, zoneId }) => ({ projectId, zoneId, count: scopes.length })),
        ),
      ),
    placed: Effect.sync(() => {
      const placed = [...memories.values()].flatMap(({ id, name, origins }) =>
        origins.flatMap(({ reference }): ReadonlyArray<PlacedMemory> =>
          reference === null
            ? []
            : [{ memoryId: id, name, threadId: reference.threadId, position: reference.position }],
        ),
      );
      return [
        ...new Map(placed.map((one) => [`${one.memoryId} ${one.threadId} ${one.position}`, one])).values(),
      ].toSorted((one, other) => one.position - other.position || compare(one.name, other.name));
    }),
  });
});

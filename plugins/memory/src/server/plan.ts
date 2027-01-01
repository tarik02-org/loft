import * as JsonText from "@loft/utils/JsonText";
import { Rejected } from "@loft/domain/error";
import { MemoryGone, MemoryState, MOST_MERGED, scopeKey } from "../Memory.ts";
import type { GivenOrigin, MemoryChange, MemoryId, MemoryStep, Origin } from "../Memory.ts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

import { problemOfMemory } from "./problems.ts";

/** Whether two states say the same: the count of changes is no part of that, nor is a pin, which is no change. */
export const saysTheSame = Schema.toEquivalence(MemoryState.mapFields(Struct.omit(["version", "isPinned"])));

const invalid = (detail: string) => new Rejected({ reason: { _tag: "Invalid" }, detail });

/** The memories a change is about, which are there already. */
export const idsIn = (change: MemoryChange): ReadonlyArray<MemoryId> => {
  switch (change._tag) {
    case "Create":
      return [];
    case "Merge":
      return change.memories.map(({ id }) => id);
    case "Update":
    case "Delete":
      return [change.id];
  }
};

const originKey = ({ text, reference }: Origin) =>
  reference === null
    ? text
    : JsonText.of([text, reference.threadId, reference.position, reference.path, reference.start]);
/** Each once: the same reason may have been given for several of those that are merged. */
const together = (origins: ReadonlyArray<Origin>): ReadonlyArray<Origin> => [
  ...new Map(origins.map((origin) => [originKey(origin), origin])).values(),
];

/**
 * What changes do to the memories they name, all from the same moment: none sees what another one does. `newId` is
 * taken for one that is made, and `originOf` knows where a reason is from.
 */
export const plan = Effect.fnUntraced(function* (
  changes: ReadonlyArray<MemoryChange>,
  known: ReadonlyMap<MemoryId, MemoryState>,
  newId: Effect.Effect<MemoryId>,
  originOf: (given: GivenOrigin) => Origin,
) {
  const ids = changes.flatMap(idsIn);
  const twice = ids.find((id, index) => ids.indexOf(id) !== index);
  if (twice !== undefined) {
    return yield* invalid(`The memory ${twice} is named twice. Make its changes one, or merge it once`);
  }

  const asRead = Effect.fnUntraced(function* (id: MemoryId, version: number) {
    const state = known.get(id);
    if (state === undefined) {
      return yield* new MemoryGone({ what: "memory", id });
    }
    return state.version === version
      ? state
      : yield* invalid(
          `The memory ${state.name} was changed since it was read: it has version ${state.version} now, and not ${version}. Nothing was written. Read it again, and decide anew`,
        );
  });
  const checked = Effect.fnUntraced(function* (state: MemoryState) {
    const trimmed = { ...state, description: state.description.trim(), body: state.body.trim() };
    const problem = problemOfMemory(trimmed);
    return problem === undefined ? trimmed : yield* invalid(problem);
  });

  const stepsOf = Effect.fnUntraced(function* (
    change: MemoryChange,
  ): Effect.fn.Return<ReadonlyArray<MemoryStep>, MemoryGone | Rejected> {
    switch (change._tag) {
      case "Create": {
        const { _tag, origin, ...said } = change;
        const after = yield* checked({
          ...said,
          origins: origin === undefined ? [] : [originOf(origin)],
          version: 1,
          isPinned: false,
        });
        return [{ memoryId: yield* newId, before: null, after, mergedInto: null }];
      }
      case "Update": {
        const { _tag, id, version, origin, dropped = [], ...said } = change;
        const before = yield* asRead(id, version);
        const after = yield* checked({
          ...before,
          ...said,
          origins: together([
            ...before.origins.filter((_, index) => !dropped.includes(index)),
            ...(origin === undefined ? [] : [originOf(origin)]),
          ]),
          version: before.version + 1,
        });
        return [{ memoryId: id, before, after, mergedInto: null }];
      }
      case "Delete":
        return [
          {
            memoryId: change.id,
            before: yield* asRead(change.id, change.version),
            after: null,
            mergedInto: null,
          },
        ];
      case "Merge": {
        const { _tag, memories, ...said } = change;
        const [first, ...others] = yield* Effect.forEach(memories, ({ id, version }) =>
          Effect.map(asRead(id, version), (before) => ({ memoryId: id, before })),
        );
        if (first === undefined || others.length === 0 || memories.length > MOST_MERGED) {
          return yield* invalid(`A merge takes from 2 to ${MOST_MERGED} memories`);
        }
        const all = [first, ...others].map(({ before }) => before);
        const after = yield* checked({
          ...first.before,
          ...said,
          origins: together(all.flatMap(({ origins }) => origins)),
          isPinned: all.some(({ isPinned }) => isPinned),
          version: first.before.version + 1,
        });
        return [
          { ...first, after, mergedInto: null },
          ...others.map((other) => Object.assign({}, other, { after: null, mergedInto: first.memoryId })),
        ];
      }
    }
  });
  const steps = (yield* Effect.forEach(changes, stepsOf)).flat();
  const places = steps.flatMap(({ after }) => (after === null ? [] : [`${scopeKey(after.scope)} ${after.name}`]));
  const same = places.find((place, index) => places.indexOf(place) !== index);
  return same === undefined
    ? steps
    : yield* invalid(`Two memories of one place would have the same name, ${same.split(" ").at(-1)}`);
});

import { asked, makeAtomically } from "@loft/database/Store";
import { rejectable } from "@loft/database/statements";
import { Rejected } from "@loft/domain/error";
import { isIn } from "@loft/domain/Zones";
import { Environments } from "@loft/plugin/server/Environments";
import { Projects } from "@loft/plugin/server/Projects";
import { Threads } from "@loft/plugin/server/Threads";
import * as Effect from "effect/Effect";
import * as SecureRandom from "effect/crypto/SecureRandom";

import * as Domain from "../Memory.ts";
import { MemoryGone } from "../Memory.ts";
import type { MemoryBatchId, MemoryScope, MemoryState, MemoryStep } from "../Memory.ts";
import type { MemoryAuthor, MemoryCall, Reach } from "./Memories.ts";
import { MemoryStore } from "./MemoryStore.ts";
import { keptOrigin } from "./origins.ts";
import { idsIn, plan, saysTheSame } from "./plan.ts";
import { problemOfBatch } from "./problems.ts";
import { reaches } from "./reach.ts";

const stateOf = ({ version, name, description, type, body, scope, origins, isPinned }: Domain.Memory): MemoryState => ({
  version,
  name,
  description,
  type,
  body,
  scope,
  origins,
  isPinned,
});

const statesIn = (found: ReadonlyArray<Domain.Memory>): ReadonlyMap<Domain.MemoryId, MemoryState> =>
  new Map(found.map((memory) => [memory.id, stateOf(memory)]));

/** From one state to another; nothing where there is neither. */
const stepsBetween = (
  memoryId: Domain.MemoryId,
  before: MemoryState | null,
  after: MemoryState | null,
): ReadonlyArray<MemoryStep> => {
  const step = { memoryId, mergedInto: null };
  if (after === null) {
    return before === null ? [] : [{ ...step, before, after }];
  }
  return [before === null ? { ...step, before, after } : { ...step, before, after }];
};

/** `Undo` of an undo does the thing again. */
const undoing = (message: string): string =>
  message.startsWith("Undo: ") ? `Redo: ${message.slice(6)}` : `Undo: ${message.replace(/^Redo: /, "")}`;

/** Changes memories, all of a batch or nothing of it, and takes batches back. */
export const makeMemoryBatches = Effect.fn("makeMemoryBatches")(function* () {
  const store = yield* MemoryStore;
  const atomically = yield* makeAtomically();
  const environments = yield* Environments;
  const projects = yield* Projects;
  const references = yield* Threads;
  const random = yield* SecureRandom.SecureRandom;

  /** Refuses a place that is gone, or that whoever writes there does not reach. */
  const checkPlace = Effect.fnUntraced(function* (scope: MemoryScope, reach: Reach | undefined) {
    if (reach !== undefined) {
      return reaches(reach, scope)
        ? undefined
        : yield* new Rejected({ reason: { _tag: "OutsideZone" }, detail: "This conversation does not work there" });
    }
    const isThere =
      scope._tag === "Global" ||
      (scope._tag === "Project"
        ? (yield* projects.list).some(({ id, zoneId }) => id === scope.projectId && zoneId === scope.zoneId)
        : scope._tag === "Environment"
          ? yield* environments.get(scope.environmentId).pipe(
              Effect.map(({ zones }) => isIn(zones, scope.zoneId)),
              Effect.orElseSucceed(() => false),
            )
          : (yield* projects.zones).some(({ id }) => id === scope.zoneId));
    return isThere
      ? undefined
      : yield* new Rejected({
          reason: { _tag: "OutsideZone" },
          detail: "The place it is for is gone, or in another zone now",
        });
  });

  /** Refuses steps to where no memory can be, or where another one has the name. */
  const check = Effect.fnUntraced(function* (steps: ReadonlyArray<MemoryStep>, reach: Reach | undefined) {
    const written = steps.flatMap(({ before, after }) => (after === null ? [] : [{ before, after }]));
    for (const { before, after } of written) {
      if (before === null || Domain.scopeKey(before.scope) !== Domain.scopeKey(after.scope)) {
        yield* checkPlace(after.scope, reach);
      }
    }
    const names = written.map(({ after }) => after.name);
    const touched = new Set(steps.map(({ memoryId }) => memoryId));
    const others = (yield* store.called(names)).filter(({ id }) => !touched.has(id));
    const taken = others.find((other) =>
      written.some(
        ({ after }) => after.name === other.name && Domain.scopeKey(after.scope) === Domain.scopeKey(other.scope),
      ),
    );
    return taken === undefined
      ? undefined
      : yield* new Rejected({
          reason: { _tag: "NameTaken" },
          detail: `There is a memory called ${taken.name} there already, with the ID ${taken.id} and version ${taken.version}. Read it, and change that one or choose another name`,
        });
  });

  const prepare = Effect.fnUntraced(function* (
    input: Domain.ApplyMemories,
    reach: Reach | undefined,
    /** `store.locked`, if they are written then. */
    read: typeof store.read,
    found: ReadonlyMap<Domain.GivenOrigin, Domain.Origin> = new Map(),
  ) {
    const problem = problemOfBatch(input);
    if (problem !== undefined) {
      return yield* new Rejected({ reason: { _tag: "Invalid" }, detail: problem });
    }
    const known = statesIn(yield* read({ ids: input.changes.flatMap(idsIn), reach }));
    const steps = yield* plan(
      input.changes,
      known,
      Effect.map(random.uuidV4(), (id) => Domain.MemoryId.make(id)),
      (given) => found.get(given) ?? keptOrigin(given.text, undefined),
    );
    yield* check(steps, reach);
    return steps;
  });

  /** Where the reasons are from that the changes give. It takes a while in a long thread, so nothing is locked for it. */
  const findOrigins = Effect.fnUntraced(function* (
    changes: Domain.ApplyMemories["changes"],
    by: MemoryCall | undefined,
  ) {
    const given = changes.flatMap((change) =>
      change._tag === "Create" || change._tag === "Update" ? (change.origin ?? []) : [],
    );
    const found = yield* Effect.forEach(given, (origin) => {
      const { text, from } = origin;
      const place =
        from !== undefined
          ? references.passage(from).pipe(
              Effect.map((reference) => ({ reference, isQuoted: true })),
              // The thread was deleted since it was selected.
              Effect.catchTag("NotFound", () => Effect.undefined),
            )
          : by === undefined
            ? Effect.undefined
            : references.quoted(by, text);
      return Effect.map(place, (quoted) => [origin, keptOrigin(text, quoted)] as const);
    });
    return new Map(found);
  });

  const write = Effect.fnUntraced(function* (
    message: string,
    steps: ReadonlyArray<MemoryStep>,
    {
      by,
      undoes = null,
      newId,
    }: {
      readonly by?: MemoryCall | undefined;
      readonly undoes?: MemoryBatchId | null;
      readonly newId: string | undefined;
    },
  ) {
    const id = Domain.MemoryBatchId.make(newId ?? (yield* random.uuidV4()));
    yield* store.write({ id, message, steps, by, undoes });
    return yield* Effect.orDie(batch(id));
  });

  const batch = Effect.fnUntraced(function* (id: MemoryBatchId) {
    return (yield* store.batch(id)) ?? (yield* new MemoryGone({ what: "batch", id }));
  });

  return {
    batch: (id: MemoryBatchId) => asked(batch(id)),
    foresee: (input: Domain.ApplyMemories, reach: Reach) => asked(prepare(input, reach, store.read)),
    apply: Effect.fn("Memories.apply")(function* (input: Domain.ApplyMemories, by?: MemoryAuthor, newId?: string) {
      const earlier = by === undefined ? undefined : yield* asked(store.batchOf(by));
      if (earlier !== undefined) {
        return earlier;
      }
      const found = yield* findOrigins(input.changes, by);
      return yield* Effect.gen(function* () {
        const made = by === undefined ? undefined : yield* store.batchOf(by);
        return (
          made ??
          (yield* write(input.message.trim(), yield* prepare(input, by?.reach, store.locked, found), { by, newId }))
        );
      }).pipe(rejectable, atomically);
    }),
    undo: Effect.fn("Memories.undo")(
      function* (id: MemoryBatchId, newId?: string) {
        // Who comes second finds it undone.
        const undoes = yield* store.lockBatch(id);
        const { message, steps, isUndone } = yield* batch(id);
        if (isUndone) {
          return yield* new Rejected({ reason: { _tag: "Answered" }, detail: "This was undone already" });
        }
        const now = statesIn(yield* store.locked({ ids: steps.map(({ memoryId }) => memoryId) }));
        const undone = yield* Effect.forEach(steps, ({ memoryId, ...recorded }) => {
          const { before, after } = recorded;
          const current = now.get(memoryId) ?? null;
          const isSame = current === null || after === null ? current === after : saysTheSame(current, after);
          // A later version than any that somebody has read.
          const version = Math.max(current?.version ?? 0, before?.version ?? 0, after?.version ?? 0) + 1;
          const next = before === null ? null : { ...before, version, isPinned: current?.isPinned ?? before.isPinned };
          return isSame
            ? Effect.succeed(stepsBetween(memoryId, current, next))
            : Effect.fail(
                new Rejected({
                  reason: { _tag: "Invalid" },
                  detail: `${after?.name ?? before?.name} was changed again since, so this cannot be undone any more. Undo the later changes first, or change it by hand`,
                }),
              );
        });
        const back = undone.flat();
        yield* check(back, undefined);
        yield* store.setUndone(id, true);
        if (undoes !== null) {
          yield* store.setUndone(undoes, false);
        }
        return yield* write(undoing(message), back, { undoes: id, newId });
      },
      rejectable,
      atomically,
    ),
  };
});

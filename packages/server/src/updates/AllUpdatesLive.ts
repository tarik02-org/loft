import { throughOutages } from "@loft/database/statements";
import { goesWithAll, HARNESSES, LOFT_ITSELF, updatableId } from "@loft/domain/Updatable";
import type { Updatable, UpdatableId, UpdateDoing } from "@loft/domain/Updatable";
import { autoUpdateAt, USUAL_MODE } from "@loft/domain/Update";
import type { UpdateMode } from "@loft/domain/Update";
import { NotFound, Rejected } from "@loft/domain/error";
import { UpdateFailed } from "@loft/plugin/server/Updatables";
import type { KindOfThings, UpdatableThing } from "@loft/plugin/server/Updatables";
import * as ErrorText from "@loft/utils/ErrorText";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Struct from "effect/Struct";

import { Catalog } from "../catalog/Catalog.ts";
import { Changes } from "../changes/Changes.ts";
import { AllUpdates } from "./AllUpdates.ts";

/** How often somebody looks for what updates by itself. */
const LOOKS = Duration.minutes(5);
/** How often it is seen whether agents are done. */
const LOOKS_FOR_REST = Duration.seconds(5);
/** What says more slowly what it has is left out this time, so that it holds up none of the others. */
const PATIENCE = Duration.seconds(5);

interface Doing {
  state: UpdateDoing;
  /** Nobody waits for agents any more. */
  readonly now: Deferred.Deferred<void>;
  readonly fiber: Fiber.Fiber<void>;
}
interface Known {
  readonly kind: KindOfThings;
  readonly thing: UpdatableThing;
}

const idOf = ({ kind, thing }: Known) => updatableId(kind.id, thing.id);

const thingsOf = (kind: KindOfThings): Effect.Effect<ReadonlyArray<Known>> =>
  kind.all.pipe(
    Effect.map((all) => all.map((thing) => ({ kind, thing }))),
    Effect.timeoutOption(PATIENCE),
    Effect.map((all) => (all._tag === "Some" ? all.value : [])),
    // BOUNDARY: Even a crashing plugin must not hide the versions reported by other providers.
    Effect.catchCause((cause) =>
      Effect.as(Effect.logWarning("Nobody knows the versions of some things", { kind: kind.id, cause }), []),
    ),
  );

export const makeAllUpdates = Effect.fn("makeAllUpdates")(function* () {
  const catalog = yield* Catalog;
  const { tell } = yield* Changes;
  const own = yield* Effect.scope;
  const kinds = new Map<string, KindOfThings>();
  const doing = new Map<UpdatableId, Doing>();
  /** Why the last one did not come, by the version that it was: another one is news again. */
  const failed = new Map<UpdatableId, { readonly newer: string | undefined; readonly why: string }>();

  const known = Effect.suspend(() =>
    Effect.map(Effect.forEach([...kinds.values()], thingsOf, { concurrency: "unbounded" }), (all) => all.flat()),
  );

  const shown = (one: Known): Updatable => {
    const id = idOf(one);
    const { name, at = null, version, newer = null, notes, isUntested, place = null, update, problem } = one.thing;
    const before = failed.get(id);
    return {
      id,
      kind: one.kind.id,
      name,
      at,
      version,
      newer,
      ...(newer === null || notes === undefined || notes.changes.trim() === "" ? {} : { notes }),
      ...(isUntested === undefined ? {} : { isUntested }),
      place,
      way: typeof update === "function" ? { _tag: "Press" } : update,
      doing: one.thing.doing ?? doing.get(id)?.state ?? null,
      problem: problem ?? (before !== undefined && before.newer === one.thing.newer ? before.why : null),
    };
  };

  const modeOf = Effect.fnUntraced(function* ({ id, mode }: KindOfThings) {
    return mode === undefined ? ((yield* catalog.settings).updates?.kinds?.[id] ?? USUAL_MODE) : yield* mode.now;
  });

  /** Waits until no agent would lose something, or a person wants it all the same. */
  const rested = Effect.fnUntraced(function* (id: UpdatableId, { agents = Effect.succeed(0) }: UpdatableThing) {
    for (;;) {
      const one = doing.get(id);
      const count = yield* agents;
      if (one === undefined || count === 0 || (yield* Deferred.isDone(one.now))) {
        return;
      }
      one.state = { _tag: "Waiting", agents: count };
      yield* Effect.timeoutOption(Deferred.await(one.now), LOOKS_FOR_REST);
    }
  });

  const eligible = Effect.fnUntraced(function* (one: Known) {
    const { updates } = yield* catalog.settings;
    const at = autoUpdateAt(updates, idOf(one), one.thing.release);
    return updates?.kinds?.[one.kind.id] === "itself" && at !== null && at <= (yield* Clock.currentTimeMillis);
  });

  const begin = Effect.fnUntraced(function* (one: Known, isNow: boolean, automatic = false) {
    const id = idOf(one);
    const { update, newer } = one.thing;
    const before = doing.get(id);
    if (before !== undefined) {
      yield* isNow ? Deferred.succeed(before.now, undefined) : Effect.void;
      return before.fiber;
    }
    const say = (state: UpdateDoing) =>
      Effect.sync(() => {
        const now = doing.get(id);
        if (now !== undefined) {
          now.state = state;
        }
      });
    failed.delete(id);
    const now = yield* Deferred.make<void>();
    if (isNow) {
      yield* Deferred.succeed(now, undefined);
    }
    const begun = yield* Deferred.make<void>();
    const fiber = yield* Deferred.await(begun).pipe(
      Effect.andThen(rested(id, one.thing)),
      Effect.andThen(
        Effect.gen(function* () {
          // Someone may have pinned it while an agent was finishing.
          if (typeof update === "function" && (!automatic || (yield* Deferred.isDone(now)) || (yield* eligible(one)))) {
            yield* say({ _tag: "Going", step: "Updating", part: null });
            yield* update((step, part) => say({ _tag: "Going", step, part: part ?? null }));
          }
        }),
      ),
      Effect.catchDefect((defect) => Effect.fail(new UpdateFailed({ detail: ErrorText.of(defect) }))),
      Effect.catchTag("UpdateFailed", ({ detail: why }) =>
        Effect.andThen(
          Effect.logWarning("A newer version did not get there", { id, newer, why }),
          Effect.sync(() => failed.set(id, { newer, why })),
        ),
      ),
      Effect.asVoid,
      Effect.ensuring(
        Effect.andThen(
          Effect.sync(() => doing.delete(id)),
          tell("updates"),
        ),
      ),
      Effect.forkIn(own),
    );
    doing.set(id, { state: { _tag: "Going", step: "Updating", part: null }, now, fiber });
    yield* Deferred.succeed(begun, undefined);
    return fiber;
  });

  /** Of kinds that have no settings of their own: those do so themselves. */
  const updateByThemselves = Effect.gen(function* () {
    for (const kind of kinds.values()) {
      if (kind.mode !== undefined || kind.isByHand === true || (yield* modeOf(kind)) !== "itself") {
        continue;
      }
      for (const one of yield* thingsOf(kind)) {
        const { newer, way, isUntested, doing: state, problem } = shown(one);
        if (
          newer !== null &&
          way._tag === "Press" &&
          state === null &&
          problem === null &&
          (isUntested !== true || kind.id === HARNESSES) &&
          (yield* eligible(one))
        ) {
          yield* begin(one, false, true);
        }
      }
    }
  });
  yield* throughOutages(updateByThemselves).pipe(
    // BOUNDARY: Report a failed update cycle without terminating the recurring update fiber.
    Effect.catchCause((cause) => Effect.logError("Nothing was updated by itself", { cause })),
    Effect.delay(LOOKS),
    Effect.forever,
    Effect.forkScoped,
  );

  const add = Effect.fn("AllUpdates.add")((kind: KindOfThings) =>
    Effect.acquireRelease(
      kinds.has(kind.id)
        ? Effect.die(new Error(`There are things of the kind ${kind.id} already`))
        : Effect.sync(() => kinds.set(kind.id, kind)),
      () => Effect.sync(() => kinds.delete(kind.id)),
    ),
  );

  const nowInUpdates = Effect.gen(function* () {
    const items = yield* known;
    const withThings = [...kinds.values()].filter((kind) => items.some((one) => one.kind === kind));
    const available = yield* Effect.forEach(withThings, (kind) =>
      Effect.map(modeOf(kind), (mode) => ({ ...Struct.pick(kind, ["id", "title", "isByHand"]), mode })),
    );
    const { updates } = yield* catalog.settings;
    const now = yield* Clock.currentTimeMillis;
    const things = items.map((one): Updatable => {
      const item = shown(one);
      const at = autoUpdateAt(updates, item.id, one.thing.release);
      if (at === null) {
        return Object.assign(item, { isPinned: true as const });
      }
      const automatic =
        one.thing.updatesItself ?? available.some(({ id, mode }) => id === item.kind && mode === "itself");
      return automatic &&
        at > now &&
        item.newer !== null &&
        item.way._tag === "Press" &&
        item.doing === null &&
        item.problem === null
        ? Object.assign(item, { waitMillis: at - now })
        : item;
    });
    return { kinds: available, things };
  });

  const checkInUpdates = Effect.suspend(() =>
    Effect.forEach(
      [...kinds.values()],
      ({ id, check = Effect.void }) =>
        // BOUNDARY: A plugin check that crashes must not interrupt sibling checks.
        Effect.catchCause(check, (cause) => Effect.logWarning("Nobody could look for newer versions", { id, cause })),
      { concurrency: "unbounded", discard: true },
    ),
  );

  const start: AllUpdates["Service"]["start"] = Effect.fn("AllUpdates.start")(function* (id, { isNow }) {
    const one = (yield* known).find((other) => idOf(other) === id);
    if (one === undefined) {
      return yield* new NotFound({ entity: "Updatable", id });
    }
    if (one.thing.newer === undefined || typeof one.thing.update !== "function") {
      return yield* new Rejected({
        reason: { _tag: "Invalid" },
        detail: `There is nothing to update of ${one.thing.name}`,
      });
    }
    yield* begin(one, isNow);
    return undefined;
  });

  const startAll = Effect.gen(function* () {
    const { updates } = yield* catalog.settings;
    const all = (yield* known).filter(
      (one) => goesWithAll(shown(one)) && updates?.exceptions?.[idOf(one)] !== "manual",
    );
    const [itself, others] = [
      all.filter(({ kind }) => kind.id === LOFT_ITSELF),
      all.filter(({ kind }) => kind.id !== LOFT_ITSELF),
    ];
    yield* Effect.forEach(others, (one) => begin(one, false), { discard: true });
    /** One that waits for agents may take days, and does not hold up the others. */
    const goesOn = Effect.sync(() => [...doing.values()].some(({ state }) => state._tag === "Going"));
    yield* goesOn.pipe(
      Effect.delay("1 second"),
      Effect.repeat({ while: (goes) => goes }),
      Effect.andThen(Effect.forEach(itself, (one) => begin(one, false), { discard: true })),
      Effect.forkIn(own),
    );
  });

  const say = Effect.fn("AllUpdates.say")(function* (id: string, mode: UpdateMode) {
    const kind = kinds.get(id);
    if (kind === undefined) {
      return yield* new NotFound({ entity: "UpdatableKind", id });
    }
    if (kind.mode !== undefined) {
      return yield* kind.mode.say(mode);
    }
    const { kinds: before } = (yield* catalog.settings).updates ?? {};
    return yield* catalog.changeSettings({ updates: { kinds: { ...before, [id]: mode } } });
  });

  return AllUpdates.of({ add, now: nowInUpdates, check: checkInUpdates, start, startAll, say });
});

export const AllUpdatesLive = Layer.effect(AllUpdates, makeAllUpdates());

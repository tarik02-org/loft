import { throughOutages } from "@loft/database/statements";
import type { EnvironmentId } from "@loft/domain/Environment";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FiberMap from "effect/FiberMap";
import * as Option from "effect/Option";

import type { EnvironmentProvider } from "@loft/plugin/server/EnvironmentProvider";
import { EnvironmentProviders } from "../environments/EnvironmentProviders.ts";
import { MachineRecords } from "../environments/MachineRecords.ts";
import type { MachineRecord } from "../environments/MachineStore.ts";
import { makeMachineClaims } from "./machineClaims.ts";
import type { MachineSteps } from "./machineSteps.ts";

export const isDue = ({ state, wanted, leaving, problem, tryAt }: MachineRecord, now: number) =>
  (state !== wanted || leaving !== null) &&
  !(state === "lost" && wanted !== "hot" && wanted !== "deleted") &&
  (problem === null || (tryAt !== null && tryAt <= now));

/**
 * Whether a step can be taken. While what made it is away, one can only be deleted, and one that was to wake fails: all of
 * them would else wake at once as that comes back.
 */
export const mayGoOn = ({ wanted }: Pick<MachineRecord, "wanted">, provider: EnvironmentProvider | undefined) =>
  provider !== undefined && (provider.away === undefined || wanted === "deleted" || wanted === "hot");

/** It is where it should be, and nobody is about to do anything with it. */
export const isSettled = ({ state, wanted, leaving }: MachineRecord) => state === wanted && leaving === null;

/** Brings each machine to where it should be, by one worker at a time. */
export const makeMachineWork = Effect.fn("makeMachineWork")(function* (steps: MachineSteps) {
  const records = yield* MachineRecords;
  const providers = yield* EnvironmentProviders;
  const claims = yield* makeMachineClaims();
  const working = yield* FiberMap.make<EnvironmentId>();
  /** Those that there was something to do for since they were last taken up. */
  const called = new Set<EnvironmentId>();

  /** Takes one step after another until the machine is what it should be, or something is in the way. */
  const bring = Effect.fnUntraced(function* (id: EnvironmentId) {
    let record = yield* records.get(id);
    while (record !== undefined && isDue(record, yield* Clock.currentTimeMillis)) {
      const now = record;
      const provider = (yield* providers.all).find((one) => one.id === now.spec.provider);
      if (provider === undefined || !mayGoOn(now, provider)) {
        return;
      }
      const done = Effect.catchTag(steps.step(now, provider), "ProviderError", (error) =>
        steps.fail(now, provider, error),
      );
      // Nobody waits for a long setup of what is to be deleted.
      const unwanted = records.until(id, (latest) => latest?.wanted === "deleted");
      yield* Effect.raceAllFirst([
        done,
        // Cut off as when the server stops, and gone on with once it is back.
        providers.gone(provider),
        ...(now.wanted === "deleted" ? [] : [unwanted]),
      ]);
      record = yield* records.get(id);
    }
  });
  const start = (id: EnvironmentId) => {
    // Who works on it may be done with looking, and only about to end.
    called.add(id);
    return FiberMap.run(
      working,
      id,
      throughOutages(claims.whileOurs(id, bring(id))).pipe(
        Effect.catchDefect((defect) =>
          Effect.logError("A machine could not be changed", { environmentId: id, defect }),
        ),
        (effect) => Effect.whileLoop({ while: () => called.delete(id), body: () => effect, step: () => {} }),
      ),
      { onlyIfMissing: true },
    );
  };

  /**
   * A machine that is where it should be, once nobody works on it any more: who brought it there is about to end, and is
   * waited for. Nothing for one that is on its way.
   */
  const atRest = Effect.fnUntraced(function* (id: EnvironmentId) {
    const settled = Effect.map(records.get(id), (record) =>
      record !== undefined && isSettled(record) ? record : undefined,
    );
    const worker = yield* FiberMap.get(working, id);
    const record = yield* settled;
    if (record === undefined || Option.isNone(worker)) {
      return record;
    }
    yield* Effect.raceFirst(
      Fiber.await(worker.value),
      // Somebody wants something else of it now, and that may take long.
      records.until(id, (latest) => latest === undefined || !isSettled(latest)),
    );
    return (yield* FiberMap.has(working, id)) ? undefined : yield* settled;
  });

  /**
   * Does something to a machine that is at rest, which nobody else changes meanwhile. It goes on also if whoever asked for
   * it is gone. Nothing is answered if the machine is on its way, or another server has it.
   */
  const alone = Effect.fnUntraced(function* <A, E>(
    id: EnvironmentId,
    work: (record: MachineRecord) => Effect.Effect<A, E>,
  ) {
    const record = yield* atRest(id);
    if (record === undefined || (yield* FiberMap.has(working, id))) {
      return undefined;
    }
    const done = yield* Deferred.make<A, E>();
    const fiber = yield* FiberMap.run(
      working,
      id,
      claims.whileOurs(
        id,
        Effect.flatMap(Effect.exit(work(record)), (exit) => Deferred.done(done, exit)),
      ),
    );
    yield* Fiber.await(fiber);
    return (yield* Deferred.isDone(done)) ? yield* Deferred.await(done) : undefined;
  });

  return { start, atRest, alone };
});
export type MachineWork = Effect.Success<ReturnType<typeof makeMachineWork>>;

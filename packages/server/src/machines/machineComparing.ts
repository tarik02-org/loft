import { ask } from "@loft/database/Store";
import type { EnvironmentId } from "@loft/domain/Environment";
import type { ShownProvider } from "@loft/domain/Machine";
import type { ProviderId } from "@loft/domain/Template";
import type { EnvironmentProvider, SeenMachine } from "@loft/plugin/server/EnvironmentProvider";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

import { Changes } from "../changes/Changes.ts";
import { EnvironmentConnections } from "../environments/EnvironmentConnections.ts";
import { EnvironmentProviders } from "../environments/EnvironmentProviders.ts";
import { isAwake, MachineRecords } from "../environments/MachineRecords.ts";
import { MachineStore } from "../environments/MachineStore.ts";
import type { MachineRecord } from "../environments/MachineStore.ts";
import type { Snapshot } from "./machineKeeper.ts";
import { ARRIVED, phase } from "./machinePhase.ts";
import type { MachineSteps } from "./machineSteps.ts";
import type { MachineWork } from "./machineWork.ts";

/** One that nothing is known of is given this long, as it may just be on its way into the database. */
const STRANGERS_STAY_MS = Duration.toMillis("1 hour");

type ProviderStanding = Pick<ShownProvider, "problem" | "since">;
const NOT_ASKED: ProviderStanding = { problem: null, since: null };

const isKnown = ({ ref, wanted, state }: MachineRecord) => ref !== null || wanted === "hot" || state === "requested";

/** Whether nobody has done anything with it since it was read, but worked there. */
const isUntouched = (now: MachineRecord, before: MachineRecord) =>
  now.state === before.state && now.wanted === before.wanted && now.leaving === null;

/** Destroys machines that Loft knows nothing of, once they have been there for a while. */
const makeStrangers = Effect.fn("makeStrangers")(function* () {
  const store = yield* MachineStore;
  /** Since when each has been seen. */
  const strangers = new Map<string, number>();
  return Effect.fnUntraced(function* (provider: EnvironmentProvider, seen: ReadonlyArray<SeenMachine>) {
    const now = yield* Clock.currentTimeMillis;
    // Nothing is known of one whose row is broken, so it stays.
    for (const { label, ref } of seen) {
      const key = `${provider.id} ${ref}`;
      const record = yield* Effect.catchTag(ask(store.get(label)), "RowBroken", () =>
        Effect.succeed("broken" as const),
      );
      if (record === "broken") {
        continue;
      }
      // A row is there before its machine, and stays after it. Without one, another Loft made it on a copy of this
      // database, from which either may have been restored.
      if (record === undefined || isKnown(record)) {
        strangers.delete(key);
      } else if (now - (strangers.get(key) ?? now) >= STRANGERS_STAY_MS) {
        yield* Effect.logWarning("A machine that was deleted is still there, and goes now", {
          provider: provider.id,
          environmentId: label,
        });
        yield* provider.destroy(ref);
        strangers.delete(key);
      } else {
        strangers.set(key, strangers.get(key) ?? now);
      }
    }
  });
});

/** Compares what is known of machines with what their providers have, and keeps how each of those has answered. */
export const makeMachineComparing = Effect.fn("makeMachineComparing")(function* (
  steps: MachineSteps,
  work: MachineWork,
  stir: Effect.Effect<unknown>,
) {
  const records = yield* MachineRecords;
  const connections = yield* EnvironmentConnections;
  const providers = yield* EnvironmentProviders;
  const changes = yield* Changes;
  const seeStrangers = yield* makeStrangers();
  /** How much each takes at its provider, as that said last. */
  const taken = new Map<EnvironmentId, Pick<SeenMachine, "takes" | "toWake">>();

  /** Compares what is known of a provider's machines with what it has. */
  const compare = Effect.fnUntraced(function* (provider: EnvironmentProvider, before: ReadonlyArray<MachineRecord>) {
    const seen = yield* provider.list;
    const byLabel = new Map<EnvironmentId, SeenMachine>(seen.map((one) => [one.label, one]));
    for (const { id } of before) {
      const { takes, toWake = 0 } = byLabel.get(id) ?? {};
      if (takes === undefined) {
        taken.delete(id);
      } else {
        taken.set(id, toWake > takes ? { takes, toWake } : { takes });
      }
    }
    for (const { id, since } of before) {
      const record = yield* work.atRest(id);
      // Only what nobody has touched since the list was asked for.
      if (record === undefined || record.since !== since) {
        continue;
      }
      const there = byLabel.get(id)?.state;
      if (phase(record).canStart && there === undefined) {
        yield* steps.lose(record);
      } else if (record.state === "hot" && there === "cold") {
        yield* connections.forget(id);
        yield* records.change(id, (latest) =>
          isUntouched(latest, record) ? { ...ARRIVED, state: "cold", wanted: "cold", keepsPrograms: false } : undefined,
        );
      } else if (record.state === "cold" && there === "hot") {
        yield* records.change(id, (latest) => (isUntouched(latest, record) ? { state: "hot" } : undefined));
        yield* stir;
      }
    }
    yield* seeStrangers(provider, seen);
  });

  // An older snapshot can finish after a replacement with the same ID has arrived.
  const compared = new WeakMap<EnvironmentProvider, number>();
  /** How each that was asked has answered, since it is so. */
  const standings = new Map<ProviderId, ProviderStanding>();
  const answered = (id: ProviderId, problem: string | null) =>
    Effect.flatMap(Clock.currentTimeMillis, (since) => {
      const before = standings.get(id);
      if (before !== undefined && before.problem === problem) {
        return Effect.void;
      }
      standings.set(id, { problem, since });
      return changes.tell("environmentProviders");
    });
  /** Providers without a machine that is awake are asked now and then only, as that may cost a connection. */
  const compareAll = Effect.fnUntraced(function* ({ all, alive }: Snapshot, isEach = false) {
    const now = yield* Clock.currentTimeMillis;
    const own = Map.groupBy(yield* alive, (one) => one.spec.provider);
    const due = all.filter(
      (provider) =>
        !provider.connecting &&
        (isEach || own.get(provider.id)?.some(isAwake) || now - (compared.get(provider) ?? 0) >= STRANGERS_STAY_MS / 2),
    );
    yield* Effect.forEach(
      due,
      (provider) => {
        compared.set(provider, now);
        return compare(provider, own.get(provider.id) ?? []).pipe(
          Effect.andThen(answered(provider.id, null)),
          Effect.catchTag("ProviderError", (error) =>
            Effect.andThen(
              answered(provider.id, error.detail),
              Effect.logInfo("A provider did not say what machines it has", {
                provider: provider.id,
                reason: error.reason,
                error,
              }),
            ),
          ),
          Effect.raceFirst(providers.gone(provider)),
        );
      },
      { concurrency: "unbounded", discard: true },
    );
  });

  return {
    compareAll,
    /** It came anew, and what it said before says nothing of it. */
    forget: (provider: EnvironmentProvider): void => {
      compared.delete(provider);
      standings.delete(provider.id);
    },
    takenBy: (id: EnvironmentId) => taken.get(id),
    standingOf: (id: ProviderId) => standings.get(id) ?? NOT_ASKED,
  };
});

// @module-tag database
import { CredentialRef } from "@loft/domain/Credential";
import { EnvironmentId } from "@loft/domain/Environment";
import type { Environment } from "@loft/domain/Environment";
import { NewMachine } from "@loft/domain/Machine";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { expect, layer } from "@effect/vitest";

import { makeEnvironmentConnections } from "../src/environments/EnvironmentConnectionsLive.ts";
import { MachineRecords } from "../src/environments/MachineRecords.ts";
import { SshIdentities } from "../src/environments/SshIdentities.ts";
import { Machines } from "../src/machines/Machines.ts";
import { environment, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { endMachines, arrived, bringProvider, folders, template } from "./support/kits/machinery.ts";

endMachines();

/** Connections of the server whose keys are in a store that answers only once it is let to. */
const makeSlow = Effect.gen(function* () {
  const isAsked = yield* Deferred.make<void>();
  const go = yield* Deferred.make<void>();
  let count = 0;
  const connections = yield* makeEnvironmentConnections().pipe(
    Effect.provideService(SshIdentities, {
      agentOf: () => Effect.die(new Error("No plugin asks here")),
      signIn: () =>
        Effect.gen(function* () {
          count += 1;
          yield* Deferred.succeed(isAsked, undefined);
          yield* Deferred.await(go);
          return { identityAgent: "/nowhere/agent.sock", identityFile: "/nowhere/key.pub" };
        }),
    }),
  );
  const here = yield* environment((yield* zone).id);
  const far: Environment = {
    ...here,
    id: EnvironmentId.make("00000000-0000-4000-8000-00000000000f"),
    target: { _tag: "Ssh", host: "far.invalid", credential: CredentialRef.make("slow/key") },
  };
  return { connections, here, far, isAsked, letGo: Deferred.succeed(go, undefined), count: () => count };
});

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("reaches an environment while the key of another one is still read", () =>
    Effect.gen(function* () {
      const { connections, here, far, isAsked } = yield* makeSlow;
      yield* Effect.forkScoped(connections.to(far));
      yield* Deferred.await(isAsked);
      const status = yield* connections.status(here);
      expect(status.home).not.toBe("");
    }),
  );

  it.effect("makes one connection for two that ask at once", () =>
    Effect.gen(function* () {
      const { connections, far, isAsked, letGo, count: asked } = yield* makeSlow;
      const both = yield* Effect.forkScoped(
        Effect.all([connections.to(far), connections.to(far)], { concurrency: "unbounded" }),
      );
      yield* Deferred.await(isAsked);
      yield* letGo;
      const [one, other] = yield* Fiber.join(both);
      const isSame = one === other;
      const count = asked();
      expect({ isSame, count }).toEqual({ isSame: true, count: 1 });
    }),
  );

  it.effect("reaches the server that each asks for, also where somebody still has the address from before", () =>
    Effect.gen(function* () {
      const { connections, here, far, letGo } = yield* makeSlow;
      yield* letGo;
      const now: Environment = { ...far, target: here.target };
      const first = yield* connections.to(far);
      yield* connections.forget(far.id);
      // As one does that looks several times, and began before the change.
      const late = yield* connections.to(far);
      const next = yield* connections.to(now);
      const again = yield* connections.to(far);
      const status = yield* connections.status(now);
      const same = yield* connections.to({ ...now, target: { ...now.target } });
      yield* connections.forget(far.id);
      const seen = {
        isAnother: late !== first && next !== late,
        isKept: again === late && same === next,
        home: status.home,
        isNew: (yield* connections.to(now)) !== next,
      };
      expect(seen).toMatchObject({ isAnother: true, isKept: true, isNew: true });
      expect(seen.home).not.toBe("");
    }),
  );

  it.effect("lets go also of a connection that is just made, with the key from before", () =>
    Effect.gen(function* () {
      const { connections, far, isAsked, letGo } = yield* makeSlow;
      const making = yield* Effect.forkScoped(connections.to(far));
      yield* Deferred.await(isAsked);
      const forgetting = yield* Effect.forkScoped(connections.forget(far.id), { startImmediately: true });
      yield* letGo;
      const before = yield* Fiber.join(making);
      yield* Fiber.join(forgetting);
      const isSame = (yield* connections.to(far)) === before;
      expect(isSame).toBe(false);
    }),
  );

  it.effect("says of a machine that falls asleep as it is reached that it sleeps", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      yield* bringProvider(of);
      const { id: zoneId } = yield* zone;
      const { id: templateId } = yield* template(of, [zoneId]);
      const { projectId } = yield* thread([], null, zoneId);
      const box = yield* (yield* Machines).create(NewMachine.make({ templateId, projectId }));
      yield* arrived(box.id, "hot");
      const records = yield* MachineRecords;
      let looks = 0;
      const connections = yield* makeEnvironmentConnections().pipe(
        Effect.provideService(SshIdentities, {
          agentOf: () => Effect.die(new Error("No plugin asks here")),
          signIn: () => Effect.die(new Error("It is no SSH server")),
        }),
        Effect.provideService(MachineRecords, {
          ...records,
          // It is looked at before a connection is taken, and again as that starts.
          get: (id) =>
            Effect.map(records.get(id), (record) => {
              looks += 1;
              return record === undefined || looks === 1 ? record : { ...record, state: "cold", wanted: "cold" };
            }),
        }),
      );
      const failure = yield* Effect.flip(connections.status(box));
      expect(failure).toMatchObject({ reason: { _tag: "Asleep" }, detail: "it is asleep" });
    }),
  );
});

import { EnvironmentId } from "@loft/domain/Environment";
import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import { waitUntil } from "@loft/domain/testing/waiting";
import { NO_ZONE } from "@loft/domain/Zones";
import { expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import { makeStoredRows, storageStoreTest } from "../src/blobs/StorageStoreTest.ts";
import { makeMachineRecords } from "../src/environments/MachineRecordsLive.ts";
import { machineStoreTest } from "../src/environments/MachineStoreTest.ts";
import { MachineGround, machineHere, machineStoreContract } from "./support/contracts/machineStore.ts";

const rows = makeStoredRows();
const Stored = Layer.mergeAll(
  machineStoreTest(rows),
  storageStoreTest(rows),
  Layer.succeed(MachineGround, {
    environment: (name) =>
      Effect.sync(() => {
        const id = EnvironmentId.make(crypto.randomUUID());
        rows.environments.set(id, { id, name, target: { _tag: "Local" }, zones: NO_ZONE });
        return id;
      }),
    thread: Effect.sync(() => ({
      id: ThreadId.make(crypto.randomUUID()),
      projectId: ProjectId.make(crypto.randomUUID()),
    })),
    passes: (time) => TestClock.adjust(time),
    now: Clock.currentTimeMillis,
  }),
);
machineStoreContract(Stored);

it.effect("tells those who wait for a machine what becomes of it, and not that somebody worked there", () =>
  Effect.gen(function* () {
    const records = yield* makeMachineRecords();
    const id = yield* machineHere();
    let looks = 0;
    const looked = (times: number) =>
      Effect.sync(() => looks).pipe(waitUntil(`look ${times} at the machine`, (now) => now >= times));
    // Time stands still, or it would look by itself now and then.
    const waiting = yield* records
      .until(id, (record) => {
        looks += 1;
        return record?.wanted === "cold";
      })
      .pipe(Effect.forkChild);
    yield* looked(1);
    expect(yield* records.change(id, () => ({ lastActiveAt: "now" }))).toBe(true);
    yield* records.change(id, () => ({ problem: "It is slow" }));
    yield* looked(2);
    yield* records.change(id, () => ({ wanted: "cold", lastActiveAt: "now" }));
    expect(yield* Fiber.join(waiting)).toMatchObject({ wanted: "cold", problem: "It is slow" });
    expect(looks).toBe(3);
  }).pipe(Effect.provide(Stored)),
);

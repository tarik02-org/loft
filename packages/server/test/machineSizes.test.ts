import { CallId } from "@loft/domain/CallId";
import type { ResizeCost } from "@loft/domain/Machine";
import { sizeOf } from "@loft/domain/Template";
import type { MachineSize, MostSize } from "@loft/domain/Template";
import { ThreadId } from "@loft/domain/Thread";
import { ProviderError } from "@loft/plugin/server/EnvironmentProvider";
import type { AwakeLimits, CreateMachine, EnvironmentProvider } from "@loft/plugin/server/EnvironmentProvider";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { MachineStore } from "../src/environments/MachineStore.ts";
import { AskedBy } from "../src/machines/AskedBy.ts";
import { Machines } from "../src/machines/Machines.ts";
import { arrived, awake, bringProvider, endMachines, folders, machine, template } from "./support/kits/machinery.ts";
import { MachinesHere } from "./support/kits/machinesHere.ts";

endMachines();

const PARTS = ["cpus", "memoryMb", "diskGb"] as const;
const SMALL: MachineSize = { cpus: 1, memoryMb: 512, diskGb: 32 };

interface Sized {
  readonly most?: MostSize;
  readonly together?: AwakeLimits;
  /** What its server has. */
  readonly has?: { readonly threads: number; readonly memory: number };
}

/** A provider that can change sizes, and what it was told. `is.costly` has all but a disk cost a restart. */
const sized = Effect.fnUntraced(function* ({ most, together, has }: Sized = {}) {
  const of = yield* folders({ suspend: true, keepsDisk: true, resize: PARTS });
  const is = { costly: false, broken: false };
  const told: Array<Partial<MachineSize>> = [];
  const created: Array<Pick<CreateMachine, keyof MachineSize>> = [];
  const change = (provider: EnvironmentProvider): EnvironmentProvider => ({
    ...provider,
    ...(most === undefined ? {} : { most }),
    ...(together === undefined ? {} : { together }),
    ...(has === undefined
      ? {}
      : {
          measure: Effect.succeed({
            system: "Linux",
            startedAt: null,
            processor: { used: 0, threads: has.threads },
            load: null,
            memory: { used: 0, size: has.memory * 1024 ** 2 },
            disks: [],
          }),
        }),
    create: (one) => {
      created.push({ cpus: one.cpus, memoryMb: one.memoryMb, diskGb: one.diskGb });
      return provider.create(one);
    },
    resize: (_ref, size, may) => {
      const cost: ResizeCost = is.costly && (size.cpus ?? size.memoryMb) !== undefined ? "restart" : "live";
      if (may === "ask" || (cost === "restart" && may === "live")) {
        return Effect.succeed(cost);
      }
      if (is.broken) {
        return Effect.fail(new ProviderError({ reason: "Refused", detail: "Its programs use more" }));
      }
      told.push(size);
      return Effect.succeed(cost);
    },
  });
  yield* bringProvider(of, change);
  return { of, is, told, created };
});

layer(MachinesHere, { excludeTestServices: true, timeout: "1 minute" })("the size of a machine", (it) => {
  it.effect("is asked for what it costs, and changed where it costs nothing", () =>
    Effect.gen(function* () {
      const { of, told, created } = yield* sized();
      const { box } = yield* awake(of);
      const { resize } = yield* Machines;
      expect(created).toEqual([SMALL]);
      const size = { ...SMALL, memoryMb: 2048 };
      expect(yield* resize(box.id, { size, may: "ask" })).toBe("live");
      expect(told).toEqual([]);
      expect(yield* resize(box.id, { size, may: "live" })).toBe("live");
      // Only what differs is said.
      expect(told).toEqual([{ memoryMb: 2048 }]);
      expect(yield* machine(box.id)).toMatchObject({ state: "hot", wanted: "hot", spec: { memoryMb: 2048, cpus: 1 } });
      expect(yield* resize(box.id, { size, may: "live" })).toBe("live");
      expect(told).toHaveLength(1);
      const record = yield* (yield* MachineStore).get(box.id);
      expect(record?.fromTemplate).toMatchObject({ memoryMb: 512 });
    }),
  );

  it.effect("is no way for an agent past what all may have together, nor for a person past what one has set", () =>
    Effect.gen(function* () {
      const { of, told } = yield* sized({ together: { cpus: 4, usualMemoryMb: 1024 } });
      const { box, projectId, templateId } = yield* awake(of);
      const { create, resize } = yield* Machines;
      yield* arrived((yield* create({ templateId, projectId })).id, "hot");
      const byAgent = Effect.provideService(AskedBy, { threadId: ThreadId.make("t"), callId: CallId.make("c") });
      const more = { size: { ...SMALL, memoryMb: 1024 }, may: "ask" } as const;
      expect(yield* Effect.flip(byAgent(resize(box.id, more)))).toMatchObject({
        reason: { _tag: "AtLimit" },
        detail: expect.stringContaining("would have 1.5 GB of memory together, and the limit is 1 GB"),
      });
      expect(yield* byAgent(resize(box.id, { size: { ...SMALL, cpus: 2 }, may: "ask" }))).toBe("live");
      expect(yield* resize(box.id, { ...more, may: "live" })).toBe("live");
      expect(yield* Effect.flip(resize(box.id, { size: { ...SMALL, cpus: 4 }, may: "live" }))).toMatchObject({
        detail: expect.stringContaining("5 CPUs together"),
      });
      expect(told).toEqual([{ memoryMb: 1024 }]);
    }),
  );

  it.effect("stays where it would cost more than was allowed, and changes with a restart that was", () =>
    Effect.gen(function* () {
      const { of, is, told } = yield* sized();
      const { box } = yield* awake(of);
      const { resize } = yield* Machines;
      is.costly = true;
      const size = { ...SMALL, cpus: 4 };
      expect(yield* resize(box.id, { size, may: "live" })).toBe("restart");
      expect(told).toEqual([]);
      expect(yield* machine(box.id)).toMatchObject({ spec: { cpus: 1 } });
      expect(yield* resize(box.id, { size, may: "restart" })).toBe("restart");
      expect(told).toEqual([{ cpus: 4 }]);
      expect(yield* arrived(box.id, "hot")).toMatchObject({ problem: null, spec: { cpus: 4 } });
    }),
  );

  it.effect("stays if its provider refuses, and it is awake again after that", () =>
    Effect.gen(function* () {
      const { of, is } = yield* sized();
      const { box } = yield* awake(of);
      const { resize } = yield* Machines;
      Object.assign(is, { costly: true, broken: true });
      const refused = yield* Effect.flip(resize(box.id, { size: { ...SMALL, cpus: 4 }, may: "restart" }));
      expect(refused).toMatchObject({ _tag: "Rejected", detail: "Its programs use more" });
      expect(yield* arrived(box.id, "hot")).toMatchObject({ problem: null, spec: { cpus: 1 } });
    }),
  );

  it.effect("is only noted for one that is archived, which is made with it, also with a smaller disk", () =>
    Effect.gen(function* () {
      const { of, told, created } = yield* sized();
      const { box } = yield* awake(of);
      const machines = yield* Machines;
      const smaller = { cpus: 2, memoryMb: 1024, diskGb: 8 };
      expect(yield* Effect.flip(machines.resize(box.id, { size: smaller, may: "restart" }))).toMatchObject({
        detail: "A disk can't be made smaller, and this one has 32 GB",
      });
      yield* machines.update(box.id, { wanted: "archived" });
      yield* arrived(box.id, "archived");
      expect(yield* machines.resize(box.id, { size: smaller, may: "live" })).toBe("live");
      yield* machines.update(box.id, { wanted: "hot" });
      yield* arrived(box.id, "hot");
      expect(told).toEqual([]);
      expect(created).toEqual([SMALL, smaller]);
    }),
  );

  it.effect("is no more than a person lets one have there, but one that has more keeps that", () =>
    Effect.gen(function* () {
      const most: MostSize = { cpus: 2, memoryMb: 1024 };
      const { of } = yield* sized({ most });
      const { box, zoneId, projectId } = yield* awake(of, { cpus: 2 });
      const { resize, create } = yield* Machines;
      const now = { ...SMALL, cpus: 2 };
      expect(yield* Effect.flip(resize(box.id, { size: { ...now, cpus: 3 }, may: "ask" }))).toMatchObject({
        reason: { _tag: "Invalid" },
        detail: "Folders on this server allows up to 2 CPUs for each sandbox",
      });
      expect(yield* Effect.flip(resize(box.id, { size: { ...now, memoryMb: 1536 }, may: "live" }))).toMatchObject({
        detail: "Folders on this server allows up to 1 GB of memory for each sandbox",
      });
      const { id: templateId } = yield* template(of, [zoneId], { memoryMb: 4096 });
      expect(yield* Effect.flip(create({ templateId, projectId }))).toMatchObject({ reason: { _tag: "Invalid" } });
      // As if it was less than the sandbox has: the limit came later.
      Object.assign(most, { cpus: 1 });
      expect(yield* resize(box.id, { size: { ...now, memoryMb: 1024 }, may: "live" })).toBe("live");
      expect(yield* resize(box.id, { size: { ...now, cpus: 1 }, may: "live" })).toBe("live");
      expect(yield* Effect.flip(resize(box.id, { size: now, may: "live" }))).toMatchObject({
        reason: { _tag: "Invalid" },
      });
    }),
  );

  it.effect("is no more than its server has", () =>
    Effect.gen(function* () {
      const { of } = yield* sized({ has: { threads: 4, memory: 2048 } });
      const { box } = yield* awake(of);
      const { resize } = yield* Machines;
      expect(yield* resize(box.id, { size: { ...SMALL, cpus: 4, memoryMb: 2048 }, may: "ask" })).toBe("live");
      expect(yield* Effect.flip(resize(box.id, { size: { ...SMALL, cpus: 5 }, may: "ask" }))).toMatchObject({
        detail: "Folders on this server has 4 CPUs",
      });
      expect(yield* Effect.flip(resize(box.id, { size: { ...SMALL, memoryMb: 2304 }, may: "ask" }))).toMatchObject({
        detail: "Folders on this server has 2 GB of memory",
      });
    }),
  );

  it.effect("cannot be changed where its provider does not say so", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      yield* bringProvider(of);
      const { box } = yield* awake(of);
      const { resize } = yield* Machines;
      const found = yield* machine(box.id);
      expect(found === undefined ? undefined : sizeOf(found.spec)).toEqual(SMALL);
      expect(yield* Effect.flip(resize(box.id, { size: { ...SMALL, cpus: 2 }, may: "ask" }))).toMatchObject({
        reason: { _tag: "Invalid" },
      });
    }),
  );
});

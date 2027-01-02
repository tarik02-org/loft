import type { EnvironmentId } from "@loft/domain/Environment";
import type { Vitals } from "@loft/domain/Vitals";
import { waitUntil } from "@loft/domain/testing/waiting";
import { ProviderError } from "@loft/plugin/server/EnvironmentProvider";
import type { EnvironmentProvider } from "@loft/plugin/server/EnvironmentProvider";
import { expect, layer } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { MachineRecords } from "../src/environments/MachineRecords.ts";
import { Machines } from "../src/machines/Machines.ts";
import { arrived, awake, bringProvider, endMachines, folders, inside, later, using } from "./support/kits/machinery.ts";
import {
  anotherHere,
  bucketHere,
  busyHere,
  MachinesHere,
  ownDiskHere,
  seesCheckout,
} from "./support/kits/machinesHere.ts";
import { keepIn } from "./support/kits/storageKit.ts";

endMachines();

// What is archived next, and when that stops, is in `makingRoom.test.ts`. This is that it is really done, and what is lost
// by it: nothing.

const GB = 1024 ** 3;

const measured = (free: number, sandboxesFree?: number): Vitals => ({
  system: "Debian 14",
  startedAt: null,
  processor: { used: 0, threads: 8 },
  load: null,
  memory: { used: 0, size: GB },
  disks:
    sandboxesFree === undefined
      ? [{ folder: "/srv", free, size: 1000 * GB }]
      : [
          { folder: "/srv/sandboxes", free: sandboxesFree, size: 1000 * GB },
          { folder: "/srv/asleep", free, size: 1000 * GB },
        ],
});

/** Machines on a disk of their own, where each takes 10 GB: once awake or asleep, and twice while it wakes. */
const onDisk = Effect.gen(function* () {
  const of = yield* folders();
  const disk = {
    free: 1000,
    least: Infinity,
    woken: 0,
    /** One that its program does not tell of. */
    hides: undefined as EnvironmentId | undefined,
    /** Whether that is from before it said how large they are. */
    isOld: false,
    /** Whether those that sleep are compressed, to 2 GB. */
    isPacked: false,
    /** Whether none can be destroyed. */
    stays: false,
    /** Free GB on the sandboxes drive when it is not the drive of sleeping ones. */
    sandboxesFree: undefined as number | undefined,
    /** How many were woken at the same time at most. */
    awakeAtOnce: 0,
    mostAtOnce: 0,
  };
  const take = (gb: number) =>
    Effect.sync(() => {
      disk.free -= gb;
      disk.least = Math.min(disk.least, disk.free);
    });
  const change = (provider: EnvironmentProvider): EnvironmentProvider => ({
    ...provider,
    keepsFree: { belowGb: 50, untilGb: 70 },
    measure: Effect.sync(() =>
      measured(disk.free * GB, disk.sandboxesFree === undefined ? undefined : disk.sandboxesFree * GB),
    ),
    list: Effect.map(provider.list, (all) =>
      all
        .filter(({ label }) => label !== disk.hides)
        .map((one) =>
          disk.isOld
            ? one
            : Object.assign(disk.isPacked ? { takes: 2 * GB, toWake: 10 * GB } : { takes: 10 * GB }, one),
        ),
    ),
    create: (one) => Effect.tap(provider.create(one), () => take(10)),
    start: (ref) =>
      Effect.gen(function* () {
        disk.woken += 1;
        disk.awakeAtOnce += 1;
        disk.mostAtOnce = Math.max(disk.mostAtOnce, disk.awakeAtOnce);
        yield* take(10);
        yield* provider.start(ref);
        yield* take(-10);
      }),
    destroy: (ref) =>
      Effect.suspend(() =>
        disk.stays
          ? Effect.fail(new ProviderError({ reason: "Unavailable", detail: "It stays" }))
          : Effect.andThen(
              provider.destroy(ref),
              Effect.andThen(
                Effect.sync(() => {
                  disk.awakeAtOnce = Math.max(0, disk.awakeAtOnce - 1);
                }),
                take(-10),
              ),
            ),
      ),
  });
  const bring = bringProvider(of, change);
  yield* bring;
  const { update } = yield* Machines;
  let passed = 0;
  return {
    of,
    disk,
    bring,
    /** One that sleeps, with a file in it. */
    asleep: Effect.gen(function* () {
      const made = yield* awake(of);
      yield* inside(of, made.box, "echo here > ~/work/file");
      yield* update(made.box.id, { wanted: "cold" });
      yield* arrived(made.box.id, "cold");
      return made;
    }),
    /** Loft looks a few minutes later. */
    looks: Effect.suspend(() => {
      passed += 3;
      return later(Duration.minutes(passed));
    }),
    room: Effect.map((yield* Machines).providers, (all) => all.find(({ id }) => id === of.id)?.room),
    queue: Effect.map((yield* Machines).providers, (all) => all.find(({ id }) => id === of.id)?.queue),
  };
});
const recordOf = (id: EnvironmentId) => Effect.flatMap(MachineRecords, ({ get }) => get(id));
const statesOf = (...all: ReadonlyArray<{ readonly box: { readonly id: EnvironmentId } }>) =>
  Effect.forEach(all, ({ box }) => Effect.map(recordOf(box.id), (record) => record?.state));

layer(MachinesHere, { excludeTestServices: true, timeout: "2 minutes" })("room on the disk of a provider", (it) => {
  it.effect("is made by archiving what was unused for longest, one after another, until there is enough", () =>
    Effect.gen(function* () {
      const { of, disk, asleep, looks, room } = yield* onDisk;
      const all = [yield* asleep, yield* asleep, yield* asleep, yield* asleep] as const;
      const [first, second, third, fourth] = all;
      disk.free = 48;
      disk.least = Infinity;
      yield* looks;
      yield* arrived(first.box.id, "archived");
      expect(yield* statesOf(...all)).toEqual(["archived", "cold", "cold", "cold"]);
      // The look that sees that it is done, and the next one.
      yield* looks;
      yield* looks;
      yield* arrived(second.box.id, "archived");
      yield* looks;
      yield* looks;
      yield* arrived(third.box.id, "archived");
      yield* looks;
      yield* looks;
      expect(yield* statesOf(...all)).toEqual(["archived", "archived", "archived", "cold"]);
      expect(yield* room).toMatchObject({ archived: 3, bytes: 30 * GB, until: expect.any(Number), stuck: null });
      // Never two at once.
      expect(disk.least).toBe(38);

      const list = (yield* Machines).list;
      const early = Effect.map(list, (found) => found.filter(({ isEarly }) => isEarly).map((one) => one.environmentId));
      expect(new Set(yield* early)).toEqual(new Set([first.box.id, second.box.id, third.box.id]));
      expect(yield* using(first.box, inside(of, first.box, "cat ~/work/file"))).toBe("here");
      expect(yield* early).not.toContain(first.box.id);
      expect(yield* using(fourth.box, inside(of, fourth.box, "cat ~/work/file"))).toBe("here");
    }),
  );

  it.effect(
    "is not made with what the server of Loft needs itself: none is woken for it, also of those that are due",
    () =>
      Effect.gen(function* () {
        const { of, disk, asleep, looks, room } = yield* onDisk;
        const all = [yield* asleep, yield* asleep] as const;
        const ownDisk = yield* ownDiskHere;
        const roomy = ownDisk.free;
        yield* Effect.addFinalizer(() => Effect.sync(() => void (ownDisk.free = roomy)));
        const isLeft = (one: (typeof all)[number]) =>
          recordOf(one.box.id).pipe(
            waitUntil("it to sleep on", (record) => record?.wanted === "cold" && record.leaving === null),
          );
        // Of 100 GB, 5 are left for it.
        ownDisk.free = () => 5.5 * GB;
        disk.woken = 0;
        disk.free = 40;
        for (const one of all) {
          yield* looks;
          yield* isLeft(one);
          yield* looks;
        }
        yield* looks;
        expect(yield* room).toMatchObject({
          archived: 0,
          stuck: { why: "failed", detail: expect.stringMatching(/only 5\.5 GB free.*Settings → Storage/) },
        });

        disk.free = 1000;
        yield* looks;
        yield* later("4 days");
        yield* recordOf(all[0].box.id).pipe(waitUntil("it to fail", (record) => record?.problem !== null));
        expect(yield* recordOf(all[0].box.id)).toMatchObject({
          state: "cold",
          problem: expect.stringContaining("only 5.5 GB free"),
        });
        expect(disk.woken).toBe(0);

        // It is used up once one is awake.
        ownDisk.free = () => (disk.woken === 0 ? 50 : 5) * GB;
        yield* later("5 days");
        yield* recordOf(all[0].box.id).pipe(
          waitUntil("it to fail again", (record) => record?.problem?.includes("only 5 GB free") === true),
        );
        expect(yield* recordOf(all[0].box.id)).toMatchObject({ state: "cold", archive: null });
        expect(yield* inside(of, all[0].box, "ls -A ~/.cache/loft")).toBe("");

        ownDisk.free = roomy;
        yield* later("6 days");
        yield* arrived(all[0].box.id, "archived");
        yield* arrived(all[1].box.id, "archived");
      }),
  );

  it.effect("is not made with what is kept or of a project at work, and then says that a person is needed", () =>
    Effect.gen(function* () {
      const { disk, asleep, looks, room } = yield* onDisk;
      const [kept, busy] = [yield* asleep, yield* asleep];
      yield* (yield* Machines).update(kept.box.id, { kept: true });
      (yield* busyHere).add(busy.projectId);
      disk.free = 20;
      yield* looks;
      yield* looks;
      expect(yield* statesOf(kept, busy)).toEqual(["cold", "cold"]);
      expect(yield* room).toMatchObject({ archived: 0, until: null, stuck: { why: "nothing" } });
      (yield* busyHere).delete(busy.projectId);
      yield* looks;
      yield* arrived(busy.box.id, "archived");
      expect((yield* room)?.stuck).toBeNull();
    }),
  );

  it.effect(
    "is made though its program knows nothing of one of them, but not by one that says of none how large it is",
    () =>
      Effect.gen(function* () {
        const { disk, asleep, looks } = yield* onDisk;
        const [first, second] = [yield* asleep, yield* asleep];
        disk.free = 40;
        disk.hides = first.box.id;
        yield* looks;
        yield* arrived(second.box.id, "archived");
        const third = yield* asleep;
        disk.isOld = true;
        yield* looks;
        yield* looks;
        expect(yield* statesOf(third)).toEqual(["cold"]);
      }),
  );

  it.effect("holds up those whose time is over too: all of them at once would fill it", () =>
    Effect.gen(function* () {
      const { disk, asleep, looks } = yield* onDisk;
      const all = [yield* asleep, yield* asleep];
      // Too little to wake even one.
      disk.free = 12;
      disk.woken = 0;
      yield* looks;
      yield* later("4 days");
      yield* later("5 days");
      expect(yield* statesOf(...all)).toEqual(["cold", "cold"]);
      expect(disk.woken).toBe(0);
    }),
  );

  it.effect("holds them up as well until it was looked at how much there is, and takes them one by one then", () =>
    Effect.gen(function* () {
      const { disk, asleep } = yield* onDisk;
      const all = [yield* asleep, yield* asleep, yield* asleep];
      // It became full while nobody looked.
      disk.free = 25;
      disk.woken = 0;
      yield* later("4 days");
      yield* arrived(all[0]?.box.id ?? expect.fail(), "archived");
      expect(yield* statesOf(...all)).toEqual(["archived", "cold", "cold"]);
      expect(disk.woken).toBe(1);
    }),
  );

  it.effect("goes on with those whose time is over, one by one, while archiving frees nothing", () =>
    Effect.gen(function* () {
      const { of, disk, asleep, room } = yield* onDisk;
      const all = [yield* asleep, yield* asleep, yield* asleep, yield* asleep, yield* asleep];
      const { update, list } = yield* Machines;
      const { box: working, projectId } = yield* awake(of);
      const path = yield* inside(
        of,
        working,
        "git init -q --bare o && git clone -q o app 2>/dev/null && cd app && pwd -P",
      );
      yield* seesCheckout(projectId, working.id, path);
      yield* update(working.id, { wanted: "cold" });
      yield* arrived(working.id, "cold");
      // As a program does that ran while it went to sleep.
      yield* (yield* FileSystem.FileSystem).writeFileString(`${path}/file`, "here");
      // An hour before their three days are over.
      let passed = 71 * 60;
      const goes = Effect.fnUntraced(function* (index: number) {
        const { box } = all[index] ?? expect.fail();
        yield* arrived(box.id, "archived");
        // Something else took what it had.
        disk.free = 40;
        passed += 3;
        yield* later(Duration.minutes(passed));
        passed += 3;
        yield* later(Duration.minutes(passed));
      });
      disk.free = 40;
      yield* later(Duration.minutes(passed));
      yield* goes(0);
      yield* goes(1);
      yield* goes(2);
      expect(yield* room).toMatchObject({ archived: 3, stuck: { why: "vain" } });
      expect(yield* statesOf(...all)).toEqual(["archived", "archived", "archived", "cold", "cold"]);

      disk.woken = 0;
      passed = 72 * 60 + 5;
      yield* later(Duration.minutes(passed));
      yield* goes(3);
      yield* goes(4);
      expect(yield* room).toMatchObject({ archived: 5, stuck: { why: "vain" } });
      yield* recordOf(working.id).pipe(
        waitUntil("it to sleep on", (one) => disk.woken === 3 && one?.wanted === "cold" && one.leaving === null),
      );
      expect(yield* recordOf(working.id)).toMatchObject({
        state: "cold",
        archive: null,
        checkouts: [{ hasChanges: true }],
      });
      const early = new Set((yield* list).filter(({ isEarly }) => isEarly).map(({ environmentId }) => environmentId));
      expect(all.map(({ box }) => early.has(box.id))).toEqual([true, true, true, false, false]);
    }),
  );

  it.effect("is not made with one that has a checkout nobody looked at, or whose work its archive would not have", () =>
    Effect.gen(function* () {
      const { of, disk, asleep, looks, room } = yield* onDisk;
      const [unseen, outside, free] = [yield* asleep, yield* asleep, yield* asleep];
      const { update } = yield* Machines;
      yield* update(outside.box.id, { wanted: "hot" });
      yield* arrived(outside.box.id, "hot");
      const path = yield* inside(of, outside.box, "git init -q app && cd app && echo here > file && pwd -P");
      yield* seesCheckout(outside.projectId, outside.box.id, path);
      yield* update(outside.box.id, { wanted: "cold" });
      yield* arrived(outside.box.id, "cold");
      // It came to be known while that slept.
      yield* seesCheckout(unseen.projectId, unseen.box.id, "/work/app");
      disk.free = 30;
      yield* looks;
      yield* arrived(free.box.id, "archived");
      yield* looks;
      yield* looks;
      expect(yield* statesOf(unseen, outside)).toEqual(["cold", "cold"]);
      expect(yield* room).toMatchObject({ archived: 1, stuck: { why: "nothing", unsaved: 2 } });
    }),
  );

  it.effect("is not made with one that turns out to have such work once it is awake", () =>
    Effect.gen(function* () {
      const { of, disk, asleep, looks, room } = yield* onDisk;
      const { box, projectId } = yield* asleep;
      const { update } = yield* Machines;
      yield* update(box.id, { wanted: "hot" });
      yield* arrived(box.id, "hot");
      const path = yield* inside(of, box, "git init -q --bare o && git clone -q o app 2>/dev/null && cd app && pwd -P");
      yield* seesCheckout(projectId, box.id, path);
      yield* update(box.id, { wanted: "cold" });
      yield* arrived(box.id, "cold");
      // As a program does that ran while it went to sleep.
      yield* (yield* FileSystem.FileSystem).writeFileString(`${path}/file`, "here");
      disk.free = 40;
      disk.woken = 0;
      yield* looks;
      yield* recordOf(box.id).pipe(waitUntil("it to sleep on", (one) => disk.woken === 1 && one?.wanted === "cold"));
      expect(yield* recordOf(box.id)).toMatchObject({
        state: "cold",
        archive: null,
        checkouts: [{ hasChanges: true }],
      });
      yield* later("2 hours");
      yield* later("4 hours");
      expect(disk.woken).toBe(1);
      expect((yield* room)?.stuck).toMatchObject({ why: "nothing", unsaved: 1 });
    }),
  );

  it.effect("is made once where two servers look at the same time", () =>
    Effect.gen(function* () {
      const { disk, bring, asleep, looks } = yield* onDisk;
      const all = [yield* asleep, yield* asleep, yield* asleep];
      const another = yield* anotherHere;
      yield* Effect.provideContext(bring, another);
      disk.free = 45;
      disk.woken = 0;
      yield* Effect.all([looks, Effect.provideContext(later("3 minutes"), another)], { concurrency: "unbounded" });
      yield* arrived(all[0]?.box.id ?? expect.fail(), "archived");
      expect(yield* statesOf(...all)).toEqual(["archived", "cold", "cold"]);
      expect(disk.woken).toBe(1);
    }),
  );

  it.effect("costs nothing while the storage for archives is away: none is woken, and all sleep on", () =>
    Effect.gen(function* () {
      let isAway = false;
      const { place } = yield* bucketHere({ ways: [undefined, () => isAway] });
      yield* keepIn(place);
      const { of, disk, asleep, looks, room } = yield* onDisk;
      const all = [yield* asleep, yield* asleep, yield* asleep] as const;
      isAway = true;
      disk.free = 40;
      disk.woken = 0;
      for (const { box } of [all[0], all[1]]) {
        yield* looks;
        yield* recordOf(box.id).pipe(waitUntil("it to sleep again", (record) => record?.wanted === "cold"));
        yield* looks;
      }
      yield* looks;
      expect(yield* room).toMatchObject({
        archived: 0,
        stuck: { why: "failed", detail: expect.stringContaining("Couldn't archive its folders") },
      });
      expect(yield* statesOf(...all)).toEqual(["cold", "cold", "cold"]);
      expect(disk.woken).toBe(0);
      expect(yield* recordOf(all[0].box.id)).toMatchObject({ problem: null, archivedEarly: false, leaving: null });
      isAway = false;
      expect(yield* using(all[0].box, inside(of, all[0].box, "cat ~/work/file"))).toBe("here");
    }),
  );

  it.effect("does not wake one again and again that could not be archived before", () =>
    Effect.gen(function* () {
      let isAway = false;
      const { place } = yield* bucketHere({ ways: [undefined, () => isAway] });
      yield* keepIn(place);
      const { disk, asleep, looks } = yield* onDisk;
      const [first, second] = [yield* asleep, yield* asleep];
      isAway = true;
      yield* (yield* Machines).update(second.box.id, { wanted: "archived" });
      yield* recordOf(second.box.id).pipe(waitUntil("it to fail", (record) => record?.problem !== null));
      isAway = false;
      disk.free = 40;
      yield* looks;
      yield* arrived(first.box.id, "archived");
      expect(yield* recordOf(second.box.id)).toMatchObject({ wanted: "cold", problem: null });
      yield* looks;
      yield* looks;
      yield* arrived(second.box.id, "archived");
    }),
  );

  it.effect("gives up one whose archive is whole however often that takes, and does not count it as failed", () =>
    Effect.gen(function* () {
      const { disk, asleep, looks, room } = yield* onDisk;
      const { box } = yield* asleep;
      disk.free = 40;
      disk.stays = true;
      yield* looks;
      yield* recordOf(box.id).pipe(waitUntil("it to stay", (record) => record?.problem !== null));
      expect(yield* recordOf(box.id)).toMatchObject({ wanted: "archived", leaving: "destroying" });
      disk.stays = false;
      yield* looks;
      yield* recordOf(box.id).pipe(waitUntil("it to be gone", (record) => record?.state === "archived"));
      yield* looks;
      expect(yield* room).toMatchObject({ archived: 1, stuck: null });
    }),
  );

  it.effect("goes by the drive of sandboxes to wake one when sleeping ones are on another drive", () =>
    Effect.gen(function* () {
      const { disk, asleep, looks, room } = yield* onDisk;
      const one = yield* asleep;
      disk.free = 2;
      disk.sandboxesFree = 12;
      disk.woken = 0;
      yield* looks;
      expect(disk.woken).toBe(0);
      expect((yield* room)?.stuck?.why).toBe("nothing");

      disk.sandboxesFree = 30;
      yield* looks;
      yield* arrived(one.box.id, "archived");
      expect(disk.woken).toBe(1);
    }),
  );

  it.effect("goes by the unpacked size of one that is compressed, for itself and for a person", () =>
    Effect.gen(function* () {
      const { disk, asleep, looks, room, queue } = yield* onDisk;
      const all = [yield* asleep, yield* asleep] as const;
      const [one, asked] = all;
      disk.isPacked = true;
      disk.free = 12;
      disk.woken = 0;
      yield* looks;
      expect((yield* room)?.stuck?.why).toBe("nothing");

      const { changeMany } = yield* Machines;
      yield* changeMany({ environmentIds: [asked.box.id], to: "archived" });
      yield* recordOf(asked.box.id).pipe(waitUntil("it to be refused", (record) => record?.problem !== null));
      expect(disk.woken).toBe(0);
      expect(yield* statesOf(...all)).toEqual(["cold", "cold"]);

      // Above the lower mark, where both files fit but not both unpacked.
      disk.free = 60;
      disk.sandboxesFree = 20;
      yield* looks;
      expect(yield* queue).not.toBeUndefined();

      disk.free = 40;
      disk.sandboxesFree = undefined;
      yield* looks;
      yield* arrived(one.box.id, "archived");
      yield* looks;
      expect(yield* room).toMatchObject({ bytes: 2 * GB });
    }),
  );

  it.effect("holds up queued archives while making room, and runs them one at a time when stuck", () =>
    Effect.gen(function* () {
      const { disk, asleep, looks, room } = yield* onDisk;
      const [first, second, third] = [yield* asleep, yield* asleep, yield* asleep];
      const { update, changeMany } = yield* Machines;
      // Only kept ones are left: roomKeeper gets stuck, and the person archives them in bulk.
      yield* update(first.box.id, { kept: true });
      yield* update(second.box.id, { kept: true });
      yield* update(third.box.id, { kept: true });
      disk.free = 40;
      yield* looks;
      expect((yield* room)?.stuck?.why).toBe("nothing");

      disk.woken = 0;
      disk.awakeAtOnce = 0;
      disk.mostAtOnce = 0;
      yield* changeMany({ environmentIds: [first.box.id, second.box.id, third.box.id], to: "archived" });
      for (const one of [first, second, third]) {
        yield* arrived(one.box.id, "archived");
      }
      expect(disk.woken).toBe(3);
      expect(disk.mostAtOnce).toBe(1);
    }),
  );

  it.effect("runs queued archives a few at a time once there is room again, though it still was in vain", () =>
    Effect.gen(function* () {
      const { disk, asleep, looks, room, queue } = yield* onDisk;
      const all = [yield* asleep, yield* asleep, yield* asleep, yield* asleep, yield* asleep, yield* asleep];
      disk.free = 40;
      yield* looks;
      for (const { box } of all.slice(0, 3)) {
        yield* arrived(box.id, "archived");
        disk.free = 40;
        yield* looks;
        yield* looks;
      }
      // Above the lower mark, but not yet above the upper one.
      disk.free = 60;
      // One fits there, and a few together do not.
      disk.sandboxesFree = 24;
      yield* looks;
      expect(yield* queue).toBe("one");
      disk.sandboxesFree = undefined;
      yield* looks;
      expect((yield* room)?.stuck?.why).toBe("vain");

      expect(yield* queue).toBeUndefined();
      disk.awakeAtOnce = 0;
      disk.mostAtOnce = 0;
      const asked = all.slice(3).map(({ box }) => box.id);
      yield* (yield* Machines).changeMany({ environmentIds: asked, to: "archived" });
      yield* Effect.forEach(asked, (id) => arrived(id, "archived"));
      expect(disk.mostAtOnce).toBeGreaterThan(1);
    }),
  );

  it.effect("refuses a queued archive that does not fit on the sandboxes drive", () =>
    Effect.gen(function* () {
      const { disk, asleep, looks, room } = yield* onDisk;
      const one = yield* asleep;
      yield* (yield* Machines).update(one.box.id, { kept: true });
      disk.free = 2;
      disk.sandboxesFree = 12;
      disk.woken = 0;
      yield* looks;
      expect((yield* room)?.stuck?.why).toBe("nothing");

      yield* (yield* Machines).changeMany({ environmentIds: [one.box.id], to: "archived" });
      yield* recordOf(one.box.id).pipe(waitUntil("it to be refused", (record) => record?.problem !== null));
      expect(disk.woken).toBe(0);
      expect(yield* recordOf(one.box.id)).toMatchObject({ state: "cold", archive: null });
      // A person's request and its error stay on the next pressure round.
      yield* looks;
      expect(yield* recordOf(one.box.id)).toMatchObject({ wanted: "archived", problem: expect.any(String) });
    }),
  );

  it.effect("has one sleep on that could not be archived halfway, and takes the next one", () =>
    Effect.gen(function* () {
      let isFull = false;
      const { place } = yield* bucketHere({
        ways: [undefined, (method) => isFull && method === "GET"],
      });
      yield* keepIn(place);
      const { of, disk, asleep, looks } = yield* onDisk;
      const [first, second] = [yield* asleep, yield* asleep];
      isFull = true;
      disk.free = 40;
      yield* looks;
      yield* recordOf(first.box.id).pipe(
        waitUntil("it to sleep again", (record) => record?.wanted === "cold" && record.leaving === null),
      );
      isFull = false;
      yield* looks;
      yield* looks;
      yield* arrived(second.box.id, "archived");
      expect(yield* statesOf(first, second)).toEqual(["cold", "archived"]);
      // They were ended for the archive.
      expect(yield* recordOf(first.box.id)).toMatchObject({ keepsPrograms: false });
      expect(yield* using(first.box, inside(of, first.box, "cat ~/work/file"))).toBe("here");
    }),
  );
});

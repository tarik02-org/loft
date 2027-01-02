import type { EnvironmentId } from "@loft/domain/Environment";
import { stays, waitUntil } from "@loft/domain/testing/waiting";
import { ProviderError } from "@loft/plugin/server/EnvironmentProvider";
import type { EnvironmentProvider } from "@loft/plugin/server/EnvironmentProvider";
import { expect, layer } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";

import { changeIn } from "../src/blobs/StorageStoreTest.ts";
import { MachineRecords } from "../src/environments/MachineRecords.ts";
import { Machines } from "../src/machines/Machines.ts";
import { MachineTemplates } from "../src/machines/MachineTemplates.ts";
import {
  arrived,
  awake,
  bringProvider,
  endMachines,
  folders,
  inside,
  later,
  machine,
  using,
} from "./support/kits/machinery.ts";
import type { Folders } from "./support/kits/machinery.ts";
import { inServerHere, MachinesHere, MachinesPlace, rowsHere, seesCheckout } from "./support/kits/machinesHere.ts";

endMachines();

/** So many of one project that sleep. */
const asleep = Effect.fnUntraced(function* (of: Folders, count: number) {
  const { create, update } = yield* Machines;
  const { box, projectId, templateId, zoneId } = yield* awake(of);
  const more = yield* Effect.forEach(Array.from({ length: count - 1 }), () => create({ templateId, projectId }));
  const boxes = [box, ...more];
  for (const { id } of boxes) {
    yield* arrived(id, "hot");
    yield* update(id, { wanted: "cold" });
    yield* arrived(id, "cold");
  }
  return { boxes, ids: boxes.map(({ id }) => id), templateId, zoneId };
});
const machinesOf = (ids: ReadonlyArray<EnvironmentId>) => Effect.forEach(ids, machine);

/** Has a provider do something of its own as one that sleeps is started: that is how an archive begins. */
const atStart =
  (first: (ref: string) => Effect.Effect<unknown, ProviderError>) =>
  (provider: EnvironmentProvider): EnvironmentProvider => ({
    ...provider,
    start: (ref) => Effect.andThen(first(ref), provider.start(ref)),
  });

layer(MachinesHere, { excludeTestServices: true, timeout: "1 minute" })("many machines", (it) => {
  it.effect("are archived a few at a time, and those that have not begun can be stopped", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      const open = yield* Deferred.make<void>();
      const begun = new Set<string>();
      yield* bringProvider(
        of,
        atStart((ref) =>
          Effect.andThen(
            Effect.sync(() => begun.add(ref)),
            Deferred.await(open),
          ),
        ),
      );
      const { ids } = yield* asleep(of, 5);
      const { changeMany, stopMany } = yield* Machines;
      yield* changeMany({ environmentIds: ids, to: "archived" });
      const count = Effect.sync(() => begun.size);
      yield* count.pipe(waitUntil("three that begin", (some) => some >= 3));
      expect(yield* count.pipe(stays((some) => some === 3))).toBe(3);
      const waiting = (yield* machinesOf(ids)).flatMap((one) => (one?.queued === undefined ? [] : [one]));
      expect(waiting.map(({ queued }) => queued)).toEqual([
        { to: "archived", refused: null },
        { to: "archived", refused: null },
      ]);
      yield* stopMany(ids);
      yield* Deferred.succeed(open, undefined);
      const stopped = waiting.map(({ environmentId }) => environmentId);
      for (const id of ids.filter((one) => !stopped.includes(one))) {
        expect(yield* arrived(id, "archived")).toMatchObject({ problem: null });
      }
      for (const one of yield* machinesOf(stopped)) {
        expect(one).toMatchObject({ state: "cold", wanted: "cold" });
        expect(one).not.toHaveProperty("queued");
      }
    }),
  );

  it.effect("go on past those that fail, which say why", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      const broken = new Set<string | null | undefined>();
      const full = new ProviderError({ reason: "Unavailable", detail: "Its disk is full" });
      yield* bringProvider(
        of,
        atStart((ref) => (broken.has(ref) ? Effect.fail(full) : Effect.void)),
      );
      const { ids } = yield* asleep(of, 4);
      const { get } = yield* MachineRecords;
      const failing = ids.slice(0, 3);
      for (const id of failing) {
        broken.add((yield* get(id))?.ref);
      }
      yield* (yield* Machines).changeMany({ environmentIds: ids, to: "archived" });
      for (const id of ids.slice(3)) {
        expect(yield* arrived(id, "archived")).toMatchObject({ problem: null });
      }
      expect(yield* machinesOf(failing)).toMatchObject(
        failing.map(() => ({ state: "cold", problem: "Its disk is full" })),
      );
    }),
  );

  it.effect("are not said to have failed if they came there by themselves before their turn", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      const scope = yield* bringProvider(of);
      const { ids } = yield* asleep(of, 1);
      const { changeMany, update } = yield* Machines;
      for (const id of ids) {
        yield* update(id, { wanted: "archived" });
        yield* arrived(id, "archived");
      }
      yield* Scope.close(scope, Exit.void);
      yield* changeMany({ environmentIds: ids, to: "archived" });
      yield* bringProvider(of);
      const done = machinesOf(ids).pipe(
        waitUntil("its turn", (all) =>
          all.every((one) => one?.queued?.to === undefined || one.queued.refused !== null),
        ),
      );
      expect((yield* done).map((one) => one?.queued)).toEqual([undefined]);
    }),
  );

  it.effect("leave one alone that somebody came to before its turn", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      yield* bringProvider(of);
      const { boxes, ids } = yield* asleep(of, 1);
      const open = yield* Deferred.make<void>();
      const others = yield* folders();
      yield* bringProvider(
        others,
        atStart(() => Deferred.await(open)),
      );
      const { ids: before } = yield* asleep(others, 3);
      const { changeMany } = yield* Machines;
      yield* changeMany({ environmentIds: before, to: "archived" });
      yield* machinesOf(before).pipe(
        waitUntil("all places taken", (all) => all.every((one) => one?.queued === undefined)),
      );
      yield* changeMany({ environmentIds: ids, to: "deleted" });
      for (const box of boxes) {
        yield* using(box, inside(of, box, "echo tide > ~/work/new"));
      }
      yield* Deferred.succeed(open, undefined);
      for (const id of before) {
        yield* arrived(id, "archived");
      }
      expect(yield* machinesOf(ids)).toMatchObject([
        { state: "hot", wanted: "hot", queued: { to: "deleted", refused: expect.stringContaining("woken") } },
      ]);
      // What is asked of it after that takes the place of the old word.
      for (const id of ids) {
        yield* changeMany({ environmentIds: [id], to: "cold" });
        expect(yield* arrived(id, "cold")).not.toHaveProperty("queued");
      }
    }),
  );

  it.effect("are asked once by a request that is sent again, whatever was done to them since", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      const scope = yield* bringProvider(of);
      const { boxes, ids } = yield* asleep(of, 2);
      const { changeMany } = yield* Machines;
      yield* Scope.close(scope, Exit.void);
      const request = { environmentIds: ids, to: "archived", newId: crypto.randomUUID() } as const;
      yield* changeMany({ ...request, environmentIds: ids.slice(0, 1) });
      yield* bringProvider(of);
      for (const id of ids.slice(0, 1)) {
        yield* arrived(id, "archived");
      }
      for (const box of boxes.slice(0, 1)) {
        yield* using(box, Effect.void);
      }
      // The server ended before it had noted it for all of them, so the rest is done now.
      yield* changeMany(request);
      for (const id of ids.slice(1)) {
        yield* arrived(id, "archived");
      }
      expect(yield* machinesOf(ids.slice(0, 1))).toMatchObject([{ state: "hot", wanted: "hot" }]);
      // Another request is another word.
      yield* changeMany({ ...request, newId: crypto.randomUUID() });
      for (const id of ids) {
        yield* arrived(id, "archived");
      }
    }),
  );

  it.effect("are brought to their template for no more than was said", () =>
    Effect.gen(function* () {
      const of = yield* folders({ suspend: true, keepsDisk: true, resize: ["cpus", "memoryMb", "diskGb"] });
      yield* bringProvider(of);
      const { ids, templateId } = yield* asleep(of, 1);
      const templates = yield* MachineTemplates;
      const { id: _id, ...said } = yield* templates.get(templateId);
      const { changeMany } = yield* Machines;
      yield* templates.update(templateId, { ...said, image: "debian:14" });
      yield* changeMany({ environmentIds: ids, to: "renewed", may: "restart" });
      const refused = machinesOf(ids).pipe(waitUntil("an answer", ([one]) => (one?.queued?.refused ?? null) !== null));
      expect(yield* refused).toMatchObject([{ state: "cold", spec: { image: "debian" } }]);
      yield* changeMany({ environmentIds: ids, to: "renewed", may: "anew" });
      const renewed = machinesOf(ids).pipe(waitUntil("the new image", ([one]) => one?.spec.image === "debian:14"));
      expect(yield* renewed).toMatchObject([{ state: "archived", wanted: "archived" }]);
    }),
  );

  it.effect("say so if their template is gone before their turn", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      yield* bringProvider(of);
      const { ids, templateId } = yield* asleep(of, 1);
      yield* (yield* MachineTemplates).remove(templateId);
      yield* (yield* Machines).changeMany({ environmentIds: ids, to: "renewed", may: "restart" });
      const refused = machinesOf(ids).pipe(waitUntil("an answer", ([one]) => (one?.queued?.refused ?? null) !== null));
      expect(yield* refused).toMatchObject([{ queued: { refused: "Its template was deleted" } }]);
    }),
  );

  it.effect("begin their days in the archive anew once they are not kept, and stay kept without a project", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      yield* bringProvider(of);
      const { ids, templateId } = yield* asleep(of, 1);
      const { changeMany, create, update } = yield* Machines;
      const alone = yield* create({ templateId, projectId: null });
      yield* arrived(alone.id, "hot");
      const [id = alone.id] = ids;
      yield* update(id, { wanted: "archived" });
      yield* arrived(id, "archived");
      yield* changeMany({ environmentIds: [id], to: "kept" });
      // It has been there for longer than any may that nobody keeps.
      changeIn((yield* rowsHere).machines, id, () => true, { since: 0 });
      yield* changeMany({ environmentIds: [id, alone.id], to: "released" });
      yield* later("1 minute");
      expect(yield* machine(id)).toMatchObject({ kept: false, state: "archived", wanted: "archived" });
      expect(yield* machine(alone.id)).toMatchObject({ kept: true, wanted: "hot" });
    }),
  );

  it.effect("say what is only in them, and how much they take", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      yield* bringProvider(of, (provider) => ({
        ...provider,
        list: Effect.map(provider.list, (all) => all.map((one) => ({ ...one, takes: 1234, toWake: 5678 }))),
      }));
      const { box, projectId } = yield* awake(of);
      const { look, update } = yield* Machines;
      const path = yield* inside(
        of,
        box,
        "cd work && git init -q app && cd app && git remote add origin https://git.test/app && touch new && pwd",
      );
      yield* seesCheckout(projectId, box.id, path);
      const alone = yield* inside(of, box, "git init -q work/alone && cd work/alone && pwd");
      yield* seesCheckout(projectId, box.id, alone);
      // Git says nothing of this one, as it is no whole checkout.
      const broken = yield* inside(of, box, "mkdir work/broken && cd work/broken && echo tide > .git && pwd");
      yield* seesCheckout(projectId, box.id, broken);
      yield* look;
      const before = yield* machine(box.id);
      expect(before).toMatchObject({ takes: 1234, toWake: 5678 });
      expect(before).not.toHaveProperty("unsaved");
      yield* update(box.id, { wanted: "cold" });
      expect(yield* arrived(box.id, "cold")).toMatchObject({
        unsaved: [
          { path, hasChanges: true, unpushed: 0 },
          { path: alone, hasChanges: false, unpushed: 0, hasNoRemote: true },
          { path: broken, hasChanges: false, unpushed: null },
        ],
      });
    }),
  );
});

layer(MachinesPlace, { excludeTestServices: true, timeout: "1 minute" })("many machines, by another server", (it) => {
  it.effect("are gone on with once Loft runs again and their provider is there", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      const ids = yield* inServerHere(
        Effect.gen(function* () {
          const scope = yield* bringProvider(of);
          const all = (yield* asleep(of, 2)).ids;
          yield* Scope.close(scope, Exit.void);
          yield* (yield* Machines).changeMany({ environmentIds: all, to: "archived" });
          return all;
        }),
      );
      yield* inServerHere(
        Effect.gen(function* () {
          expect(yield* machinesOf(ids)).toMatchObject(ids.map(() => ({ state: "cold", queued: { to: "archived" } })));
          yield* bringProvider(of);
          for (const id of ids) {
            yield* arrived(id, "archived");
          }
        }),
      );
    }),
  );
});

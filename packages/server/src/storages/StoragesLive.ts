import { rejectable } from "@loft/database/statements";
import { ask } from "@loft/database/Store";
import { NotFound, Rejected } from "@loft/domain/error";
import type { Storage, StorageId, PluginPlace } from "@loft/domain/Storage";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Blobs } from "../blobs/Blobs.ts";
import { StorageStore } from "../blobs/StorageStore.ts";
import type { StorageRow } from "../blobs/StorageStore.ts";
import { MachineStoreLive } from "../environments/MachineStoreLive.ts";
import { StoredFiles } from "../files/StoredFiles.ts";
import { makeMoving } from "./moving.ts";
import { Storages } from "./Storages.ts";

const inUse = (detail: string) => new Rejected({ reason: { _tag: "InUse" }, detail });

/** Nothing new comes to one that is being emptied. */
const unlessLeft = ({ name, movesTo }: StorageRow) =>
  movesTo === null ? Effect.void : Effect.fail(inUse(`${name} is being moved to another storage`));

export const makeStorages = Effect.fn("makeStorages")(function* () {
  const store = yield* StorageStore;
  const blobs = yield* Blobs;
  const files = yield* StoredFiles;
  const moving = yield* makeMoving();

  /** Nor does one go that another one is moved to. */
  const unlessFilled = Effect.fnUntraced(function* ({ id, name }: StorageRow) {
    const filling = (yield* ask(store.all)).find(({ movesTo }) => movesTo === id);
    return filling === undefined ? undefined : yield* inUse(`${filling.name} is being moved to ${name}`);
  });

  const get = Effect.fnUntraced(function* (id: StorageId) {
    const found = (yield* ask(store.all)).find((one) => one.id === id);
    return found ?? (yield* new NotFound({ entity: "Storage", id }));
  });

  const mustBeThere = ({ id, name }: StorageRow) =>
    Effect.flatMap(blobs.areThere([id]), (isThere) =>
      isThere
        ? Effect.void
        : Effect.fail(
            new Rejected({ reason: { _tag: "Unavailable" }, detail: `The plugin that opens ${name} isn't available` }),
          ),
    );

  const shown = Effect.fnUntraced(function* (row: StorageRow) {
    const { id, name, place, takesNew, count, size, movesTo, moveSize, moveProblem, unmoved } = row;
    return {
      id,
      name,
      place,
      isAway: !(yield* blobs.areThere([id])),
      takesNew,
      count,
      size,
      moving:
        movesTo === null
          ? null
          : {
              to: movesTo,
              done: moveSize === 0 ? 0 : Math.max(0, 1 - size / moveSize),
              problem: moveProblem,
              unmoved: yield* ask(store.named(unmoved)),
            },
    } satisfies Storage;
  });

  const list = Effect.flatMap(ask(store.all), (all) => Effect.forEach(all, shown));

  const add = Effect.fn("Storages.add")(function* (name: string, place: PluginPlace, newId?: string) {
    yield* blobs.check({ name, place });
    return yield* ask(store.add({ name, place }, newId));
  });

  const change: Storages["Service"]["change"] = Effect.fn("Storages.change")(function* (id, { name, ...way }) {
    const { place } = yield* get(id);
    if (place._tag === "Folder") {
      return yield* inUse("The server's folder can't be changed");
    }
    const changed = { name, place: { ...place, ...way } };
    yield* blobs.check(changed, (yield* files.someIn(id)) ?? (yield* moving.someArchiveIn(id)));
    return yield* ask(store.change(id, changed));
  });

  const use = Effect.fn("Storages.use")(function* (id: StorageId) {
    const row = yield* get(id);
    yield* unlessLeft(row);
    yield* mustBeThere(row);
    yield* ask(store.use(id));
  });

  const move = Effect.fn("Storages.move")(function* (id: StorageId, to: StorageId) {
    const [from, target] = [yield* get(id), yield* get(to)];
    if (id === to) {
      return yield* inUse(`Choose a different storage than ${from.name}`);
    }
    yield* unlessLeft(target);
    yield* Effect.forEach([from, target], mustBeThere, { discard: true });
    yield* unlessFilled(from);
    if (from.takesNew) {
      yield* ask(store.use(to));
    }
    yield* ask(store.move(id, to));
    return yield* moving.stir;
  });

  const stop = Effect.fn("Storages.stop")(function* (id: StorageId) {
    yield* get(id);
    yield* ask(store.stop(id));
    yield* moving.stir;
  });

  const remove = Effect.fn("Storages.remove")(function* (id: StorageId) {
    const row = yield* get(id);
    const { name, place, takesNew, count } = row;
    if (place._tag === "Folder") {
      return yield* inUse("The server's folder can't be removed");
    }
    if (takesNew) {
      return yield* inUse(`${name} is used for new files`);
    }
    if (count > 0) {
      return yield* inUse(`${name} isn't empty`);
    }
    yield* unlessFilled(row);
    yield* moving.clear(id);
    return yield* rejectable(store.remove(id));
  });

  return Storages.of({ list, add, change, use, move, stop, remove });
});

export const StoragesLive = Layer.effect(Storages, makeStorages()).pipe(Layer.provide(MachineStoreLive));

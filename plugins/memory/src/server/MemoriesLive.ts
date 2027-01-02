import { asked } from "@loft/database/Store";
import { Projects } from "@loft/plugin/server/Projects";
import { Threads } from "@loft/plugin/server/Threads";
import * as SearchWords from "@loft/utils/SearchWords";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import type * as Domain from "../Memory.ts";
import { MemoryGone } from "../Memory.ts";
import type { ApplyMemories, MemoryBatchId, MemoryId } from "../Memory.ts";
import { Memories } from "./Memories.ts";
import type { MemoryAuthor, MemoryCall, Reach } from "./Memories.ts";
import { MemoryStore } from "./MemoryStore.ts";
import { quietly } from "./discreetly.ts";
import { makeMemoryBatches } from "./memoryBatches.ts";

const HISTORY_SHOWN = 100;

const lineOf = ({ body: _body, origins: _origins, ...line }: Domain.Memory): Domain.MemoryLine => line;

const isThere = (projects: ReadonlyArray<{ readonly id: string }>) => {
  const ids = new Set(projects.map(({ id }) => id));
  return ({ scope }: Pick<Domain.Memory, "scope">): boolean => scope._tag !== "Project" || ids.has(scope.projectId);
};

export const makeMemories = Effect.fn("makeMemories")(function* () {
  const store = yield* MemoryStore;
  const places = yield* Projects;
  const references = yield* Threads;
  const { batch, foresee, apply, undo } = yield* makeMemoryBatches();

  const reachOf = places.whereabouts;

  // Not by the database, which may not know the capital letters of people.
  const find = Effect.fn("Memories.find")(function* (words: string, reach?: Reach) {
    const wanted = SearchWords.of(words);
    const found = yield* asked(store.find({ reach }));
    // What a thread reaches is there. Those of a deleted project come back with it, if somebody restores that.
    const all = reach === undefined ? found.filter(isThere(yield* places.list)) : found;
    const [byName, byText] = [
      all.filter(({ name, description }) => SearchWords.areIn(`${name} ${description}`, wanted)),
      all.filter(({ name, description, body }) => SearchWords.areIn(`${name} ${description} ${body}`, wanted)),
    ];
    return [...new Set([...byName, ...byText])].map(lineOf);
  }, quietly);

  const get = Effect.fn("Memories.get")(function* (id: MemoryId) {
    const [memory] = yield* asked(store.read({ ids: [id] }));
    return memory ?? (yield* new MemoryGone({ what: "memory", id }));
  }, quietly);

  const read = Effect.fn("Memories.read")(function* (wanted: ReadonlyArray<string>, reach: Reach) {
    const found = yield* asked(store.find({ ids: wanted, names: wanted, reach }));
    yield* asked(store.noteRead(found.map(({ id }) => id)));
    return found;
  }, quietly);

  const foreseeInMemories = Effect.fn("Memories.foresee")((input: ApplyMemories, reach: Reach) =>
    quietly(foresee(input, reach)),
  );

  const applyInMemories = Effect.fnUntraced(function* (input: ApplyMemories, by?: MemoryAuthor, newId?: string) {
    return yield* quietly(apply(input, by, newId));
  });

  const madeBy = Effect.fn("Memories.madeBy")((call: MemoryCall) => quietly(asked(store.batchOf(call))));

  const pin = Effect.fn("Memories.pin")(function* (id: MemoryId, isPinned: boolean) {
    return (yield* asked(store.pin(id, isPinned))) ? undefined : yield* new MemoryGone({ what: "memory", id });
  }, quietly);

  const history = quietly(asked(store.history(HISTORY_SHOWN)));

  const batchInMemories = Effect.fn("Memories.batch")((id: MemoryBatchId) => quietly(batch(id)));

  const undoInMemories = Effect.fnUntraced(function* (id: MemoryBatchId, newId?: string) {
    return yield* quietly(undo(id, newId));
  });

  const ofThread: Memories["Service"]["ofThread"] = Effect.fn("Memories.ofThread")(function* (id) {
    const all = yield* asked(store.placed);
    const shown = yield* references.shownIn(id, all);
    return shown.map(({ memoryId, name, position }) => ({ memoryId, name, position }));
  }, quietly);

  return Memories.of({
    reachOf,
    find,
    get,
    read,
    foresee: foreseeInMemories,
    apply: applyInMemories,
    madeBy,
    pin,
    history,
    batch: batchInMemories,
    undo: undoInMemories,
    ofThread,
  });
});

export const MemoriesLive = Layer.effect(Memories, makeMemories());

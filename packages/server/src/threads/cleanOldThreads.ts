import { ask } from "@loft/database/Store";
import { passingOver } from "@loft/database/statements";
import { DAY } from "@loft/domain/settling";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Catalog } from "../catalog/Catalog.ts";
import { OldThreadStore } from "./OldThreadStore.ts";
import { settledNow } from "./settledNow.ts";

/** So that a Loft with years of threads has nobody wait for it. The others are for the next hour. */
const AT_ONCE = 20;

/** Cleans up the oldest threads that are due by the settings: of settled projects, with nothing that is still to come. */
export const cleanOldThreads = Effect.gen(function* () {
  const catalog = yield* Catalog;
  const settings = yield* catalog.settings;
  const days = settings.files?.cleanThreadsAfterDays;
  if (days === undefined) {
    return;
  }
  const store = yield* OldThreadStore;
  const { projects, threads, settled } = yield* settledNow;
  const pinned = new Set(projects.flatMap(({ id, pin }) => (pin === null ? [] : [id])));
  const now = yield* Clock.currentTimeMillis;
  const due = threads
    .filter(
      ({ projectId, updatedAt, isBusy, waits, isClean }) =>
        !isClean &&
        !isBusy &&
        !waits &&
        settled.has(projectId) &&
        !pinned.has(projectId) &&
        now - updatedAt > days * DAY,
    )
    .toSorted((one, other) => one.updatedAt - other.updatedAt)
    .slice(0, AT_ONCE);
  yield* Effect.forEach(
    due,
    ({ id }) => ask(store.clean(id, days)).pipe(passingOver("An old thread was not cleaned up", { thread: id })),
    { discard: true },
  );
}).pipe(Effect.withSpan("cleanOldThreads"));

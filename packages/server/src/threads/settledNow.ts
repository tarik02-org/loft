import { ask } from "@loft/database/Store";
import { waitsWhile } from "@loft/domain/WaitsFor";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Catalog } from "../catalog/Catalog.ts";
import { PluginRegistry } from "../registry/PluginRegistry.ts";
import { Projects } from "../projects/Projects.ts";
import { OldThreadStore } from "./OldThreadStore.ts";
import { settlingProjects } from "./settledProjects.ts";
import { Waiting } from "./Waiting.ts";

/** The projects that are settled now, by all that is known of every thread: so it is nothing to ask often. */
export const settledNow = Effect.gen(function* () {
  const catalog = yield* Catalog;
  const waiting = yield* (yield* Waiting).all;
  const threads = (yield* ask((yield* OldThreadStore).all)).map((thread) => {
    const { id, isWorking, isNew, closedAt, needsPerson, asksAside } = thread;
    const waits = waitsWhile(waiting.get(id) ?? [], { isPutAway: closedAt !== null });
    return Object.assign(thread, {
      waits: waiting.has(id),
      goesOn: isWorking || isNew || needsPerson || waits.length > 0,
      asks: asksAside,
    });
  });
  const known = {
    projects: yield* (yield* Projects).list,
    zones: yield* catalog.zones,
    settings: yield* catalog.settings,
    threads,
    outcomes: yield* (yield* PluginRegistry).outcomes.all,
  };
  return { projects: known.projects, threads, ...settlingProjects(known, yield* Clock.currentTimeMillis) };
}).pipe(Effect.withSpan("settledNow"));

import { ask } from "@loft/database/Store";
import type { Limits } from "@loft/domain/Auth";
import type { Step } from "@loft/domain/Citation";
import { actsWith, levelsAt, reachesZone } from "@loft/domain/grants";
import type { Level } from "@loft/domain/Level";
import type { Project, ProjectId } from "@loft/domain/Project";
import { byId, lineTo } from "@loft/domain/projectTree";
import { parseFragmentId } from "@loft/domain/Reference";
import type { Item, ItemHead, Thread, ThreadId } from "@loft/domain/Thread";
import type { ZoneId } from "@loft/domain/Zone";
import * as Effect from "effect/Effect";

import { Catalog } from "../catalog/Catalog.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import { contentWithin, partsWithin, projectsBeside, threadsBeside, wayWithin } from "../history/told.ts";
import { Projects } from "../projects/Projects.ts";

/** What there is for whoever has limits, and what is told of it. Of several, only what each of them lets through. */
export interface Within {
  /** As they are: what of them is told is for who tells it. */
  readonly projects: Effect.Effect<ReadonlyArray<Project>>;
  /** Those of them where it may write to threads, start and stop them, and not only read. */
  readonly acting: Effect.Effect<ReadonlyArray<Project>>;
  /** The levels that hold it in one; none where it does not reach. */
  readonly levelsIn: (id: ProjectId) => Effect.Effect<ReadonlyArray<Level>>;
  /** Whether it reaches what is kept for a zone, or without one for all of Loft. */
  readonly reachesZone: (zoneId: ZoneId | null) => boolean;
  /** Of these, those in reach, with what they say of other threads as far as those are too. */
  readonly threads: (found: ReadonlyArray<Thread>) => Effect.Effect<ReadonlyArray<Thread>>;
  /** Of a thread in reach, what is told of its items: `history/told.ts`. */
  readonly items: <One extends Pick<Item, "content"> & Partial<Pick<ItemHead, "parts">>>(
    items: ReadonlyArray<One>,
  ) => Effect.Effect<ReadonlyArray<One>>;
  readonly way: (way: ReadonlyArray<Step>) => Effect.Effect<ReadonlyArray<Step>>;
}

export const makeWithin = Effect.fn("makeWithin")(function* () {
  const catalog = yield* Catalog;
  const projects = yield* Projects;
  const threadStore = yield* ThreadStore;

  return (limits: ReadonlyArray<Limits>): Within => {
    /** Of each of them. */
    const levels = Effect.map(Effect.all([projects.list, catalog.levels]), ([all, made]) => {
      const known = byId(all);
      return (id: ProjectId) => {
        const line = lineTo<ProjectId, Project>(known, id);
        return limits.map((one) => levelsAt(one, line, made));
      };
    });
    const goingIn = (isMeant: (levels: ReadonlyArray<Level>) => boolean) =>
      Effect.map(Effect.all([projects.list, levels]), ([all, levelsOf]) =>
        all.filter(({ id }) => levelsOf(id).every(isMeant)),
      );
    const reached = goingIn((held) => held.length > 0);
    const isIn = Effect.map(reached, (all) => {
      const ids = new Set(all.map(({ id }) => id));
      return ({ projectId }: Thread) => ids.has(projectId);
    });
    const knownAmong = Effect.fnUntraced(function* (ids: ReadonlyArray<ThreadId>) {
      const found = ids.length === 0 ? [] : (yield* ask(threadStore.some([...new Set(ids)]))).filter(yield* isIn);
      const known = new Set(found.map(({ id }) => id));
      return (id: ThreadId) => known.has(id);
    });

    return {
      projects: reached,
      acting: goingIn(actsWith),
      levelsIn: (id) =>
        Effect.map(levels, (levelsOf) => {
          const held = levelsOf(id);
          return held.every((one) => one.length > 0) ? held.flat() : [];
        }),
      reachesZone: (zoneId) => limits.every((one) => reachesZone(one, zoneId)),
      threads: Effect.fnUntraced(function* (found) {
        const here = found.filter(yield* isIn);
        const isKnown = yield* knownAmong(
          here.flatMap(({ parent, forkedFrom, startedBy }) =>
            [parent, forkedFrom, startedBy].flatMap((one) => (one === null ? [] : [one.threadId])),
          ),
        );
        const ifKnown = <One extends { readonly threadId: ThreadId }>(one: One | null) =>
          one !== null && isKnown(one.threadId) ? one : null;
        return here.map((thread): Thread =>
          Object.assign({}, thread, {
            parent: ifKnown(thread.parent),
            forkedFrom: ifKnown(thread.forkedFrom),
            startedBy: ifKnown(thread.startedBy),
          }),
        );
      }),
      items: Effect.fnUntraced(function* (items) {
        const isLinking = items.some(({ content }) => projectsBeside(content).length > 0);
        const known = new Set((isLinking ? yield* reached : []).map(({ id }) => id));
        const reach = {
          thread: yield* knownAmong(items.flatMap(({ content }) => threadsBeside(content))),
          project: (id: ProjectId) => known.has(id),
        };
        return items.map((item) =>
          Object.assign(
            {},
            item,
            { content: contentWithin(item.content, reach) },
            item.parts === undefined ? {} : { parts: partsWithin(item.content, item.parts) },
          ),
        );
      }),
      way: Effect.fnUntraced(function* (way) {
        return wayWithin(way, yield* knownAmong(way.flatMap(({ id }) => parseFragmentId(id)?.threadId ?? [])));
      }),
    };
  };
});

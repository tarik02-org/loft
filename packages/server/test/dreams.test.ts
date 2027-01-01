// @module-tag database
import { ask } from "@loft/database/Store";
import type { MemoryScope } from "@loft/plugin-memory/Memory";
import { ModelId } from "@loft/domain/Model";
import type * as Thread from "@loft/domain/Thread";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { ThreadStore } from "../src/history/ThreadStore.ts";
import { Projects } from "../src/projects/Projects.ts";
import { apply, created, dreaming, forgetAll, GLOBAL, project, WITH_MEMORY } from "./support/kits/memoryKit.ts";
import { zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { texts } from "./support/plain.ts";
import { saveSettings } from "./support/saidSettings.ts";
import { itemsOf } from "./support/threads.ts";

// Dream in all places at once: `docs/internals/services.md`. Where and when one begins is in `dreaming.test.ts` of the
// plugin. Here are the threads that it comes to.

const MODEL = { model: ModelId.make("demo/echo") };
/** With a model for threads that nobody begins, and with nothing left after it, whatever became of it. */
const tidied = <A, E, R>(test: Effect.Effect<A, E, R>) =>
  Effect.andThen(saveSettings(MODEL), test).pipe(Effect.ensuring(Effect.orDie(forgetAll)));

const remember = (word: string, scope: MemoryScope, count = 3) =>
  apply(`About ${word}`, ...Array.from({ length: count }, (_, at) => created(`${word}-${at}`, scope)));
/** Once none is at work, and none follows. */
const done = Effect.flatMap(dreaming, ({ state }) => state).pipe(
  waitUntil("all dreams to end", ({ working, waiting }) => working + waiting === 0),
);
const dreams = Effect.flatMap(ThreadStore, ({ list }) => ask(list)).pipe(
  Effect.map((all) => all.filter(({ title }) => title.startsWith("Dream: "))),
);
const askedIn = Effect.fnUntraced(function* ({ id }: Pick<Thread.Thread, "id">) {
  return texts(yield* itemsOf(id))[0] ?? "";
});
let count = 0;
/** A project in a zone of its own, by names that no other test has. */
const harbour = Effect.gen(function* () {
  const { id: zoneId } = yield* zone;
  const name = `Harbour ${(count += 1)}`;
  const { id: projectId } = yield* project(zoneId, name);
  return { name, projectId, zoneId, scope: { _tag: "Project", zoneId, projectId } as const };
});

layer(LoftTest({ plugins: WITH_MEMORY }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("begins one for each place where something has changed, and none a second time", () =>
    Effect.gen(function* () {
      const dream = yield* dreaming;
      const { name, projectId, zoneId, scope } = yield* harbour;
      yield* remember("tide", scope);
      yield* remember("zone", { _tag: "Zone", zoneId });
      yield* remember("all", GLOBAL);
      yield* remember("few", (yield* harbour).scope, 2);
      expect(yield* dream.changed).toBe(3);
      expect(yield* dream.everywhere(null)).toBe(3);
      yield* done;
      const begun = yield* dreams;
      expect(begun).toHaveLength(3);
      const said = yield* Effect.forEach(begun, askedIn);
      const ofProject = said.find((text) => text.includes(`the project ${name}`));
      expect(ofProject).toContain("memory-dream");
      expect(ofProject).toContain("<nothing />");
      expect(said.filter((text) => text.includes("all that are global"))).toHaveLength(1);
      // It sees the place from inside, and what is global from a project that sees nothing else.
      const projects = yield* Projects;
      const parents = yield* Effect.forEach(begun, (one) =>
        Effect.map(projects.get(one.projectId), ({ parentId }) => parentId),
      );
      expect(parents.filter((parent) => parent === projectId)).toHaveLength(2);
      expect(parents).toContain(null);
      expect(yield* dream.changed).toBe(0);
      expect(yield* dream.everywhere(null)).toBe(0);
    }).pipe(tidied),
  );
});

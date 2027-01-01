// @module-tag database
import type * as Thread from "@loft/domain/Thread";
import { ModelId } from "@loft/domain/Model";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { Catalog } from "../src/catalog/Catalog.ts";
import { Projects } from "../src/projects/Projects.ts";
import { Threads } from "../src/threads/Threads.ts";
import { environment, removeProject, say, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, resultOf } from "./support/plain.ts";
import { ofTool } from "./support/policies.ts";

const search = (at: { readonly id: Thread.ThreadId }) =>
  Effect.map(say(at.id, call("search_threads", { words: "x" })), (items) => resultOf(items)?.isError);

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("changes only what an update names", () =>
    Effect.gen(function* () {
      const threads = yield* Threads;
      const { id } = yield* thread();
      yield* threads.update(id, { effort: "high" });
      const renamed = yield* threads.update(id, { title: "Renamed" });
      const moved = yield* threads.update(id, { model: ModelId.make("demo/other"), effort: null });
      expect(renamed).toMatchObject({ title: "Renamed", model: ModelId.make("demo/echo"), effort: "high" });
      expect(moved).toMatchObject({ title: "Renamed", model: ModelId.make("demo/other"), effort: null });
    }),
  );

  it.effect("lets a policy decide for every project where it holds, from the next message on", () =>
    Effect.gen(function* () {
      const catalog = yield* Catalog;
      const projects = yield* Projects;
      const { id: zoneId } = yield* zone;
      const project = (name: string) => projects.make({ parentId: null, zoneId, name, settings: {} });
      const [one, free] = [yield* project("one"), yield* project("free")];
      const [inside, other] = [yield* thread([], one.id), yield* thread([], free.id)];
      const said = { name: `policy ${zoneId}`, holds: [{ _tag: "Project", projectId: one.id }] } as const;
      const never = ofTool("loft/search_threads", "never");
      const { id } = yield* catalog.createPolicy({ ...said, lines: [never] });
      const seen = [yield* search(inside), yield* search(other)];
      yield* catalog.updatePolicy(id, { ...said, lines: [] });
      seen.push(yield* search(inside));
      yield* catalog.updatePolicy(id, { ...said, holds: [{ _tag: "Everywhere" }], lines: [never] });
      seen.push(yield* search(other));
      yield* catalog.removePolicy(id);
      seen.push(yield* search(other));
      expect(seen).toEqual([true, false, false, true, false]);
    }),
  );

  it.effect("removes a zone only when no project is in it, whatever else is for it", () =>
    Effect.gen(function* () {
      const catalog = yield* Catalog;
      const { id } = yield* zone;
      const { projectId } = yield* thread([yield* environment(id)]);
      const full = yield* Effect.flip(catalog.removeZone(id));
      yield* removeProject(projectId);
      yield* catalog.removeZone(id);
      const empty = (yield* catalog.zones).some((left) => left.id === id);
      expect(full).toMatchObject({ _tag: "Rejected", reason: { _tag: "InUse" } });
      expect(empty).toBe(false);
    }),
  );
});

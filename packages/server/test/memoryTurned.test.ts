// @module-tag database
import { MEMORY } from "@loft/plugin-memory/Memory";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { Plugins } from "../src/plugins/Plugins.ts";
import { Projects } from "../src/projects/Projects.ts";
import { Skills } from "../src/skills/Skills.ts";
import { forgetAll, kept, save, use, WITH_MEMORY } from "./support/kits/memoryKit.ts";
import { thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { projectIn } from "./support/threads.ts";

const turn = (isOn: boolean) => Effect.flatMap(Plugins, (plugins) => Effect.orDie(plugins.turn(MEMORY, isOn)));

/** After each test, whatever became of it. */
const tidied = Effect.ensuring(Effect.orDie(forgetAll));

layer(LoftTest({ plugins: WITH_MEMORY }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect(
    "keeps what is remembered while it is off, in the zone where that was, wherever its project goes meanwhile",
    () =>
      Effect.gen(function* () {
        const [{ id: zoneId }, { id: elsewhere }] = [yield* zone, yield* zone];
        const { id } = yield* projectIn(zoneId, { name: "beach" });
        const at = yield* thread([], id);
        yield* save(at, "tides", { scope: "parent" });
        yield* turn(false);
        const off = yield* use(at, "memory_search", {});
        const skills = (yield* (yield* Skills).list).map(({ name }) => name);
        yield* (yield* Projects).enter(id, elsewhere);
        yield* turn(true);
        const left = yield* use(at, "memory_search", {});
        yield* (yield* Projects).enter(id, zoneId);
        const seen = {
          zoneId,
          id,
          off,
          skills,
          left,
          back: (yield* kept).get("tides")?.scope,
          found: yield* use(at, "memory_search", {}),
        };
        expect(seen.off.isError).toBe(true);
        expect(seen.skills).not.toContain("memory-dream");
        expect(seen.back).toEqual({ _tag: "Project", zoneId: seen.zoneId, projectId: seen.id });
        expect(seen.left.text).toBe("No memory.");
        expect(seen.found.text).toContain("tides");
      }).pipe(tidied),
  );
});

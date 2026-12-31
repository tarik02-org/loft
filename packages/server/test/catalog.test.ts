// @module-tag database
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { Catalog } from "../src/catalog/Catalog.ts";
import { Terminals } from "../src/terminals/Terminals.ts";
import { environment, unasked, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { waitUntil } from "@loft/domain/testing/waiting";
import { onlyIn } from "@loft/domain/Zones";

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("has an environment in a zone once, however often that is named", () =>
    Effect.gen(function* () {
      const catalog = yield* Catalog;
      const { id } = yield* zone;
      const made = yield* catalog.createEnvironment({
        name: "named-twice",
        target: { _tag: "Ssh", host: "machine.example" },
        zones: onlyIn(id, id),
      });
      yield* catalog.removeEnvironment(made.id);
      const seen = { made, id };
      expect(seen.made.zones).toEqual(onlyIn(seen.id));
    }),
  );

  it.effect("knows which shells an environment has once something began there, whatever is saved of it", () =>
    Effect.gen(function* () {
      const [catalog, terminals] = [yield* Catalog, yield* Terminals];
      const { cwd: _cwd, ...here } = yield* environment((yield* zone).id);
      expect(here.shells).toBeUndefined();
      const { projectId } = yield* unasked([here]);
      const names = Effect.map(catalog.environment(here.id), ({ shells = [] }) => shells.map(({ name }) => name));
      yield* terminals.close((yield* terminals.open(projectId, here)).id);
      yield* names.pipe(waitUntil("the shells of the environment", (found) => found.includes("bash")));

      const saved = yield* catalog.updateEnvironment(here.id, { ...here, shell: "bash" });
      expect(saved.shell).toBe("bash");
      expect(yield* names).toContain("bash");
      const { id, title } = yield* terminals.open(projectId, saved, { shell: "bash" });
      expect(title).toBe(`Bash in ${here.name}`);
      yield* terminals.close(id);
      const refused = yield* Effect.flip(terminals.open(projectId, { ...saved, shell: "shoal" }));
      expect(refused.message).toContain('has no shell "shoal"');
      expect(yield* terminals.shells(projectId)).toEqual([]);
    }),
  );
});

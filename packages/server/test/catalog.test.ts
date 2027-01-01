// @module-tag database
import { ProjectId } from "@loft/domain/Project";
import { waitUntil } from "@loft/domain/testing/waiting";
import { onlyIn } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { Catalog } from "../src/catalog/Catalog.ts";
import { Terminals } from "../src/terminals/Terminals.ts";
import { environment, unasked, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("changes a preset and its places together, independently of its settings", () =>
    Effect.gen(function* () {
      const catalog = yield* Catalog;
      const { projectId } = yield* unasked();
      const project = { _tag: "Project", projectId } as const;
      const inZone = { _tag: "Zone", zoneId: (yield* zone).id } as const;
      const input = {
        name: "Quiet work",
        description: "Only on weekdays",
        mode: "default",
        priority: -1,
        settings: { isQuiet: true },
      } as const;
      const made = yield* catalog.createPreset({ ...input, holds: [project, inZone, project] });
      const { id } = made;
      const read = Effect.map(catalog.presets, (all) => all.find((one) => one.id === id));
      expect(made).toEqual({ ...input, id, holds: [project, inZone] });
      expect(yield* Effect.flip(catalog.createPreset(made))).toMatchObject({
        _tag: "Rejected",
        reason: { _tag: "NameTaken" },
      });

      const everywhere = { _tag: "Everywhere" } as const;
      const changed = {
        name: "Before shipping",
        mode: "enforced",
        priority: Number.MAX_SAFE_INTEGER,
      } as const;
      const missing = ProjectId.make("gone");
      const refused = yield* Effect.flip(
        catalog.updatePreset(id, { ...changed, holds: [everywhere, { _tag: "Project", projectId: missing }] }),
      );
      expect(refused).toMatchObject({ _tag: "NotFound", entity: "Project", id: missing });
      expect((yield* catalog.defaults).presets).toContainEqual(made);

      const updated = yield* catalog.updatePreset(id, { ...changed, holds: [everywhere, everywhere] });
      expect(updated).toEqual({ ...changed, id, holds: [everywhere], settings: input.settings });
      expect(yield* read).toEqual(updated);

      const configured = yield* catalog.configurePreset(id, { instructions: "Run the tests" });
      expect(configured).toEqual({ ...updated, settings: { isQuiet: true, instructions: "Run the tests" } });
      expect(yield* read).toEqual(configured);

      yield* catalog.removePreset(id);
      expect(yield* read).toBeUndefined();
      expect(yield* Effect.flip(catalog.configurePreset(id, { isQuiet: null }))).toMatchObject({
        _tag: "NotFound",
        entity: "Preset",
        id,
      });
      expect(yield* Effect.flip(catalog.updatePreset(id, updated))).toMatchObject({
        _tag: "NotFound",
        entity: "Preset",
        id,
      });
    }),
  );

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

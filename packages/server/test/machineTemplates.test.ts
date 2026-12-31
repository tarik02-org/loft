// @module-tag database
import { expect, layer } from "@effect/vitest";
import { ProviderId, TemplateName } from "@loft/domain/Template";
import { ALL_ZONES } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { MachineTemplates } from "../src/machines/MachineTemplates.ts";
import { MachineTemplatesLive } from "../src/machines/MachineTemplatesLive.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";

layer(Layer.provideMerge(MachineTemplatesLive, MigratedDatabase))("templates", (it) => {
  it.effect("keeps the tag that one follows, and changes its image only from the one that was meant", () =>
    Effect.gen(function* () {
      const templates = yield* MachineTemplates;
      const said = {
        name: TemplateName.make("box"),
        zones: ALL_ZONES,
        provider: ProviderId.make("p"),
        image: "box@sha256:1",
        cpus: 1,
        memoryMb: 512,
        setup: "true",
        folders: ["~/work"],
        retention: {},
        growsTo: { memoryMb: 2048 },
        follows: "nightly",
      } as const;
      const first = yield* templates.create(said);
      const { id } = first;
      expect(yield* templates.changeImage(first, "box@sha256:2")).toBe(true);
      expect(yield* templates.changeImage(first, "box@sha256:3")).toBe(false);
      expect(yield* templates.get(id)).toEqual({ ...said, id, image: "box@sha256:2" });
      // Whoever saves something else of it has read it before that.
      yield* templates.update(id, { ...said, cpus: 2 });
      expect(yield* templates.get(id)).toMatchObject({ cpus: 2, image: "box@sha256:2" });
      yield* templates.update(id, { ...said, image: "tub@sha256:1" });
      expect(yield* templates.get(id)).toMatchObject({ image: "tub@sha256:1" });
      const { follows: _follows, ...still } = said;
      yield* templates.update(id, still);
      expect(yield* templates.get(id)).toEqual({ ...still, id });
      // An update that was on its way finds the same image, and nothing that follows.
      expect(yield* templates.changeImage(first, "box@sha256:2")).toBe(false);
    }),
  );
});

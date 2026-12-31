import type { PluginId } from "@loft/domain/Plugin";
import type { KnownOutcomes } from "@loft/plugin/server/Outcomes";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ProjectOutcomes } from "./ProjectOutcomes.ts";

export const ProjectOutcomesLive = Layer.sync(ProjectOutcomes, () => {
  const known = new Set<{ readonly plugin: PluginId; readonly outcomes: KnownOutcomes }>();
  return ProjectOutcomes.of({
    register: (plugin, outcomes) =>
      Effect.asVoid(
        Effect.acquireRelease(
          Effect.sync(() => {
            const one = { plugin, outcomes };
            known.add(one);
            return one;
          }),
          (one) => Effect.sync(() => known.delete(one)),
        ),
      ),
    all: Effect.suspend(() =>
      Effect.forEach(
        known,
        ({ plugin, outcomes }) =>
          outcomes.all.pipe(
            Effect.catchDefect((defect) =>
              Effect.as(Effect.logError("What a plugin knows of projects is not known", { plugin, defect }), undefined),
            ),
          ),
        { concurrency: "unbounded" },
      ),
    ).pipe(Effect.map((all) => (all.includes(undefined) ? [] : all.flatMap((some) => some ?? [])))),
  });
});

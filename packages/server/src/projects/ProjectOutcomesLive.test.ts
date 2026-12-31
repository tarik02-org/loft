import { PluginId } from "@loft/domain/Plugin";
import { ProjectId } from "@loft/domain/Project";
import type { Outcome } from "@loft/domain/ProjectOutcome";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { ProjectOutcomes } from "./ProjectOutcomes.ts";
import { ProjectOutcomesLive } from "./ProjectOutcomesLive.ts";

const projectId = ProjectId.make("project");
const done: Outcome = { _tag: "Done", projectId, at: 1, because: "#1 merged" };
const notYet: Outcome = { _tag: "NotYet", projectId, because: "It is planned" };

layer(ProjectOutcomesLive)("what plugins know of projects", (it) => {
  it.effect("is there while they run, and nothing is done while one of them can't say", () =>
    Effect.gen(function* () {
      const { all, register } = yield* ProjectOutcomes;
      const registered = (name: string, outcomes: Effect.Effect<ReadonlyArray<Outcome>>) =>
        register(PluginId.make(name), { all: outcomes });
      yield* registered("coding", Effect.succeed([done]));
      const both = yield* Effect.scoped(Effect.andThen(registered("automation", Effect.succeed([notYet])), all));
      const broken = yield* Effect.scoped(Effect.andThen(registered("tracker", Effect.die("It is broken")), all));
      expect({ both, broken, after: yield* all }).toEqual({ both: [done, notYet], broken: [], after: [done] });
    }),
  );
});

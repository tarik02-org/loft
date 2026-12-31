import type { EnvironmentId } from "@loft/domain/Environment";
import { McpServerName } from "@loft/domain/McpServer";
import type { ProjectId } from "@loft/domain/Project";
import { expect, layer } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";

import { AnsweredServerStore } from "../../../src/mcp/AnsweredServerStore.ts";

/** Projects and environments that are there. */
export class AnsweredGround extends Context.Service<
  AnsweredGround,
  { readonly project: Effect.Effect<ProjectId>; readonly environment: Effect.Effect<EnvironmentId> }
>()("@loft/server/test/AnsweredGround") {}

/** What a store of what was said of servers in files promises, wherever it keeps that. */
export const answeredServerStoreContract = <E>(where: Layer.Layer<AnsweredServerStore | AnsweredGround, E>) => {
  layer(where)("a store of what was said of servers in files", (it) => {
    it.effect("has what was said last of each, by its project, its file and its name there", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* AnsweredServerStore, yield* AnsweredGround];
        const [projectId, other] = [yield* ground.project, yield* ground.project];
        const environmentId = yield* ground.environment;
        const one = { projectId, environmentId, file: "/srv/.mcp.json", entry: "db", digest: "a", server: null };
        const agreed = { ...one, digest: "b", server: McpServerName.make("db") };
        const elsewhere = { ...one, file: "/srv/.cursor/mcp.json" };
        yield* store.put(one);
        yield* store.put(elsewhere);
        yield* store.put({ ...one, projectId: other });
        yield* store.put(agreed);
        expect(yield* store.ofProject(projectId)).toEqual([elsewhere, agreed]);
        expect(yield* store.ofProject(other)).toEqual([{ ...one, projectId: other }]);
      }),
    );
  });
};

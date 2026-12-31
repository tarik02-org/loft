import * as NodeServices from "@effect/platform-node/NodeServices";
import { buildPlugin } from "@loft/plugin-build/buildPlugin";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import type { TestProject } from "vite-plus/test/node";

declare module "vite-plus/test" {
  interface ProvidedContext {
    /** The file of the Claude plugin, as a person adds it. */
    readonly claudeFile: Uint8Array;
  }
}

/**
 * Builds the Claude plugin before the files that need it begin (`vite.config.ts`). Each on its own took most of the time
 * of its hook for it: whatever they load comes from the one process of Vitest, one after the other.
 */
export default (project: TestProject): Promise<void> =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const here = (place: string) => path.fromFileUrl(new URL(place, import.meta.url));
    const { file } = yield* buildPlugin(
      yield* here("../../../../../plugins/claude"),
      yield* here("../../../node_modules"),
    );
    project.provide("claudeFile", file);
  }).pipe(Effect.provide(NodeServices.layer), Effect.runPromise);

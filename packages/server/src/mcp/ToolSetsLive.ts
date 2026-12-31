import { isOwnName } from "@loft/domain/McpServer";
import type { PluginId } from "@loft/domain/Plugin";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ToolSets } from "./ToolSets.ts";

interface Taken {
  readonly set: string;
  readonly plugin: { readonly id: PluginId; readonly name: string };
}

export const makeToolSets = () => {
  const all = new Set<Taken>();
  const ownerOf = (set: string) => [...all].find((one) => one.set === set)?.plugin;
  return ToolSets.of({
    take: (set, plugin) =>
      Effect.acquireRelease(
        Effect.suspend(() => {
          if (isOwnName(set)) {
            return Effect.die(new Error(`Loft calls its own tools ${set}`));
          }
          const owner = ownerOf(set);
          if (owner !== undefined && owner.id !== plugin.id) {
            return Effect.die(new Error(`The plugin “${owner.name}” has tools called ${set} already`));
          }
          const taken = { set, plugin };
          all.add(taken);
          return Effect.succeed(taken);
        }),
        (taken) => Effect.sync(() => all.delete(taken)),
      ),
    ownerOf: (set) => Effect.sync(() => ownerOf(set)?.name),
  });
};

export const ToolSetsLive = Layer.sync(ToolSets, makeToolSets);

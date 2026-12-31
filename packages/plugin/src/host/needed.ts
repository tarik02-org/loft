import { PluginId } from "@loft/domain/Plugin";

import type { AnyTag, Plugin } from "../Plugin.ts";

/** Whose a service is, by its key: `coding/Adapters`. */
export const giverOf = ({ key }: AnyTag) => PluginId.make(key.split("/", 1)[0] ?? "");

/** Those that a plugin cannot do without. */
export const neededBy = ({ needs, uses }: Pick<Plugin, "needs" | "uses">): ReadonlyArray<PluginId> => [
  ...new Set([...needs.map(({ id }) => id), ...uses.map(giverOf)]),
];

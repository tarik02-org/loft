import { PluginId } from "@loft/domain/Plugin";

export const PLUGIN = PluginId.make("kubernetes");

/** What the server's half tells of, and so the second word of the keys by which the app keeps it. */
export const TOPICS = { clusters: "clusters", watches: "watches" } as const;

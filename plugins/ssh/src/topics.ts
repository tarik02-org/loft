import { PluginId } from "@loft/domain/Plugin";

export const PLUGIN = PluginId.make("ssh");

/** What the server's half tells of, and so the second word of the keys by which the app keeps it. */
export const TOPICS = { hosts: "hosts", shells: "shells" } as const;

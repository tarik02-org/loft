import { PluginId } from "@loft/domain/Plugin";

export const PLUGIN = PluginId.make("portal");

/** What the server's half tells of, and so the second word of the keys by which the app keeps it. */
export const TOPICS = { portals: "portals", domain: "domain" } as const;

/** The page of the app that leads the person into a portal of their own. */
export const ENTER = "enter";

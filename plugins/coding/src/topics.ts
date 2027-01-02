import { PluginId } from "@loft/domain/Plugin";
import { STATUSES } from "@loft/plugin/statuses";

export const PLUGIN = PluginId.make("coding");
/** Below which its half in the server answers with pictures. */
export const PICTURE = "picture";
/** The same for a file as Git keeps it in a checkout. */
export const BLOB = "blob";

/**
 * What the plugin's half in the server tells of, and so the second word of the keys by which the app keeps it: it is read
 * again when that changes.
 */
export const TOPICS = {
  accounts: "accounts",
  links: "links",
  repositories: "repositories",
  spoken: "spoken",
  mine: "mine",
  myIssues: "myIssues",
  statuses: STATUSES,
} as const;

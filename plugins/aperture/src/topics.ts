import { STATUSES } from "@loft/plugin/statuses";

/**
 * What the plugin's half in the server tells of, and so the second word of the keys by which the app keeps it. Browsers
 * and their tabs are one: a table can be in one topic only, and what is read of tabs is by the project of their browser.
 */
export const TOPICS = {
  servers: "servers",
  browsers: "browsers",
  ports: "ports",
  ways: "ways",
  statuses: STATUSES,
} as const;

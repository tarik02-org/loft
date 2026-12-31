import type { Failed } from "../site/launching.ts";

/** What an agent is told of its build that did not get well. `own` is the version that goes on. */
export const describeFailed = (own: string, { why, log }: typeof Failed.Type): string =>
  `Your build of Loft did not get well, and ${own} goes on. ${why}. This is the last of its log:\n${log.trim() === "" ? "(nothing)" : log.trimEnd()}`;

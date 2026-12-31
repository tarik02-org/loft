import type { Thing } from "@loft/domain/Permission";

import { PLUGIN } from "../topics.ts";

/** What agents do on hosts, as people decide about it, with the tools that do it. */
const DEEDS = [
  { label: "Run commands", tools: ["run"] },
  { label: "Change files", tools: ["write", "upload"] },
  { label: "Read files", tools: ["read", "download"] },
] as const;

/** The same on all hosts of a group, as policies speak of it. */
export const permissionsOf = (group: string) =>
  DEEDS.map(({ label, tools }) => ({
    label,
    things: tools.map((tool): Thing => ({ _tag: "Tool", tool: `${PLUGIN}/${tool}`, group })),
  }));

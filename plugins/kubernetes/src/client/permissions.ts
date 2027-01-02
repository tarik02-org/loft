import type { Thing } from "@loft/domain/Permission";

import { PLUGIN } from "../topics.ts";

/** What agents change in clusters, as people decide about it, with the tools that do it. */
const DEEDS = [
  { label: "Restart and scale", tools: ["restart", "scale"] },
  { label: "Reconcile, suspend and resume Flux", tools: ["reconcile", "suspend", "resume"] },
  { label: "Apply manifests", tools: ["apply"] },
  { label: "Delete", tools: ["delete"] },
  { label: "Run commands in containers", tools: ["exec"] },
] as const;

/** The same in all of a cluster, as policies speak of it. */
export const permissionsOf = (cluster: string) =>
  DEEDS.map(({ label, tools }) => ({
    label,
    things: tools.map((tool): Thing => ({ _tag: "Tool", tool: `${PLUGIN}/${tool}`, group: cluster })),
  }));

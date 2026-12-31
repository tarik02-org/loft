import type { Thing } from "@loft/domain/Permission";

import { PLUGIN } from "../topics.ts";

/** What agents do with buckets, as people decide about it, with the tools that do it. */
const DEEDS = [
  { label: "List and read", tools: ["list", "read"] },
  { label: "Download files", tools: ["download"] },
  { label: "Upload files", tools: ["upload"] },
  { label: "Delete files", tools: ["delete"] },
  { label: "Make public links", tools: ["link"] },
] as const;

/** For one bucket, or for all of a connection, as policies speak of it. */
export const permissionsOf = (of: { readonly target: string } | { readonly group: string }) =>
  DEEDS.map(({ label, tools }) => ({
    label,
    things: tools.map((tool): Thing => ({ _tag: "Tool", tool: `${PLUGIN}/${tool}`, ...of })),
  }));

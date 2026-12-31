import type { Effort } from "@loft/domain/Model";

/** What people read of each level. */
export const EFFORTS: Readonly<Record<Effort, string>> = {
  off: "Off",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Max",
};

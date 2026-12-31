import type { Effort, Speed } from "@loft/domain/Model";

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

export const SPEEDS: Readonly<Record<Speed, string>> = { normal: "Normal", fast: "Fast", ultrafast: "Ultrafast" };

import type { BrowserState } from "../Browser.ts";

export const STATES: Readonly<Record<BrowserState, string>> = {
  running: "Running",
  starting: "Starting",
  asleep: "Asleep, wakes when you open it",
  suspended: "Suspended",
  failed: "Failed",
  gone: "Deleted in Aperture",
};

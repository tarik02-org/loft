import * as Schema from "effect/Schema";

import { wholeIn } from "./limits.ts";
import type { Span } from "./limits.ts";

export const RETENTION_SPANS = {
  coolAfterMinutes: { min: 0, max: 10_080 },
  archiveAfterDays: { min: 0, max: 365 },
  deleteAfterDays: { min: 0, max: 3650 },
  longestRunHours: { min: 1, max: 168 },
} as const satisfies Record<string, Span>;
export const MACHINE_SPANS = { ...RETENTION_SPANS, atOnce: { min: 1, max: 100 } } as const;

/** How long an environment that Loft made is kept as it is. What is left out is said elsewhere; zero is never. */
const spans = {
  /** Without activity, before it goes to sleep. */
  coolAfterMinutes: Schema.optionalKey(wholeIn(RETENTION_SPANS.coolAfterMinutes)),
  /** Asleep, before its folders are archived and it is given up. */
  archiveAfterDays: Schema.optionalKey(wholeIn(RETENTION_SPANS.archiveAfterDays)),
  /** Archived, before nothing of it is left. */
  deleteAfterDays: Schema.optionalKey(wholeIn(RETENTION_SPANS.deleteAfterDays)),
  /** For how long one command keeps it awake. */
  longestRunHours: Schema.optionalKey(wholeIn(RETENTION_SPANS.longestRunHours)),
};

/** What a template says of those made from it. */
export const Retention = Schema.Struct(spans);
export type Retention = typeof Retention.Type;

export const MachineSettings = Schema.Struct({
  ...spans,
  /** How many of those in this zone or project may be awake at the same time. What a server takes is its own to say. */
  atOnce: Schema.optionalKey(wholeIn(MACHINE_SPANS.atOnce)),
});
export type MachineSettings = typeof MachineSettings.Type;

/** What holds where nobody says anything. */
export const USUAL: Required<Retention> = {
  coolAfterMinutes: 15,
  archiveAfterDays: 3,
  deleteAfterDays: 30,
  longestRunHours: 4,
};

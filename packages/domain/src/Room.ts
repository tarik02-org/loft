import * as Schema from "effect/Schema";

import { wholeIn } from "./limits.ts";

// How much of the disk of a server stays free of sandboxes, and what Loft does for that: `docs/internals/environments.md`.

const GB = 1024 ** 3;

export const ROOM_GB = { min: 1, max: 10_000 } as const;

/** What a person says of the room on a server. What is `null` goes by the size of its disk. */
export const SaidRoom = Schema.Struct({
  isKept: Schema.Boolean,
  /** With less than that free, sandboxes are archived. */
  belowGb: Schema.NullOr(wholeIn(ROOM_GB)),
  /** That goes on until so much is free. */
  untilGb: Schema.NullOr(wholeIn(ROOM_GB)),
});
export type SaidRoom = typeof SaidRoom.Type;

export const USUAL_ROOM: SaidRoom = { isKept: true, belowGb: null, untilGb: null };

type Marks = Pick<SaidRoom, "belowGb" | "untilGb">;

/**
 * The marks for a disk of so many bytes. To archive a sandbox takes as much room as it has for a moment, so there is enough
 * for a large one at the lower mark, but not more than a fifth of a small disk.
 */
export function marksOf({ belowGb, untilGb }: Marks, size: number): { readonly below: number; readonly until: number } {
  const all = size / GB;
  const below = belowGb ?? Math.max(1, Math.round(Math.min(all / 5, Math.max(25, Math.min(50, all / 20)))));
  const until = untilGb !== null && untilGb > below ? untilGb : Math.round(below * 1.5);
  return { below: below * GB, until: until * GB };
}

/** Whether the upper mark is above the lower one, as far as both are said. */
export const areInOrder = ({ belowGb, untilGb }: Marks): boolean =>
  belowGb === null || untilGb === null || untilGb > belowGb;

/** Why Loft cannot make more room by itself. */
export const Stuck = Schema.Struct({
  /**
   * - `nothing`: no sandbox is left that may be archived early.
   * - `vain`: some were, and there is no more room than before.
   * - `failed`: they could not be archived.
   */
  why: Schema.Literals(["nothing", "vain", "failed"]),
  detail: Schema.NullOr(Schema.String),
  /** For `nothing`: how many sandboxes are asleep there whose archive would lose work, where only such are left. */
  unsaved: Schema.optionalKey(Schema.Int),
});
export type Stuck = typeof Stuck.Type;

/** What Loft does to have room on a server, or did last. */
export const ShownRoom = Schema.Struct({
  /** In milliseconds since the epoch. */
  since: Schema.Finite,
  /** When there was enough again. */
  until: Schema.NullOr(Schema.Finite),
  /** How many sandboxes were archived for that, and how much room they took, in bytes. */
  archived: Schema.Int,
  bytes: Schema.Finite,
  stuck: Schema.NullOr(Stuck),
});
export type ShownRoom = typeof ShownRoom.Type;

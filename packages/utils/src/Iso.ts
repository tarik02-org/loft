import * as DateTime from "effect/DateTime";

// Times for machines and agents, from the milliseconds that Loft keeps.

/** `2026-01-31T18:05:00.000Z` */
export const of = (at: number): string => DateTime.formatIso(DateTime.makeUnsafe(at));

/** `2026-01-31T18:05` */
export const minute = (at: number): string => of(at).slice(0, 16);

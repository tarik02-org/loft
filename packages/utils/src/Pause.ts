import type * as Duration from "effect/Duration";
import * as Schedule from "effect/Schedule";

/** Between two tries of what may take days: twice as long each time, until it is the longest. */
export const growing = ({ first, longest }: { readonly first: Duration.Input; readonly longest: Duration.Input }) =>
  Schedule.min([Schedule.exponential(first), Schedule.spaced(longest)]);

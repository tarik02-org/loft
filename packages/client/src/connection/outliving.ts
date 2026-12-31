import * as Effect from "effect/Effect";

/**
 * The most that browsers let requests take along that outlive their page, all of them together, in bytes, less what
 * stands around it. They refuse one that is over it.
 */
const MOST_OUTLIVING = 60_000;
/** What those take that are not answered yet. */
let onTheirWay = 0;
const encoder = new TextEncoder();
/** Whether a request with this can go on when the page is gone, if it is made now. */
export const fitsOutliving = (payload: unknown): boolean =>
  onTheirWay + encoder.encode(JSON.stringify(payload)).length < MOST_OUTLIVING;

/** Counts a request that outlives the page, until it is answered. */
export const countOutliving = <A, E, R>(bytes: number, request: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      onTheirWay += bytes;
    }),
    () => request,
    () =>
      Effect.sync(() => {
        onTheirWay -= bytes;
      }),
  );

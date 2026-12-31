import type { Return } from "@loft/plugin/server/Returns";
import * as Effect from "effect/Effect";

import { FROM, fromIn, WHEN, whenIn } from "../Compaction.ts";
import { paysLate } from "./pays.ts";

/** Whether to sum a thread up as somebody comes back to it, also where it was to be done before and was not. */
export const onReturn = Effect.fn("Compaction.onReturn")(function* ({ size, price, option }: Return) {
  return (
    price !== null &&
    paysLate(size, price) &&
    whenIn(yield* option(WHEN)) !== "never" &&
    size >= fromIn(yield* option(FROM))
  );
});

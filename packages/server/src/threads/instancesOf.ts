import * as Effect from "effect/Effect";

import type { Instances } from "../equipment/Instances.ts";

/** What there is of these; what is gone is left out. */
export const instancesOf = Effect.fnUntraced(function* (instances: Instances["Service"], refs: ReadonlyArray<string>) {
  return refs.length === 0 ? [] : (yield* instances.list).filter(({ ref }) => refs.includes(ref));
});

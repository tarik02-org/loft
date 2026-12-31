import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { EndedThreads } from "./EndedThreads.ts";

export const EndedThreadsLive = Layer.sync(EndedThreads, () => {
  let known: EndedThreads["Service"]["get"] | undefined;
  return EndedThreads.of({
    get: (id) => Effect.suspend(() => known?.(id) ?? Effect.undefined),
    serve: (get) =>
      Effect.sync(() => {
        known = get;
      }),
  });
});

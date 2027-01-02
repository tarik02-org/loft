import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { EndedThreads } from "./EndedThreads.ts";
import type { ThreadId } from "@loft/domain/Thread";

export const EndedThreadsLive = Layer.sync(EndedThreads, () => {
  let known: EndedThreads["Service"]["get"] | undefined;

  const getInThreads = Effect.fn("EndedThreads.get")((id: ThreadId) =>
    Effect.suspend(() => known?.(id) ?? Effect.undefined),
  );

  const serve: EndedThreads["Service"]["serve"] = Effect.fnUntraced(function* (get) {
    return yield* Effect.sync(() => {
      known = get;
    });
  });

  return EndedThreads.of({ get: getInThreads, serve });
});

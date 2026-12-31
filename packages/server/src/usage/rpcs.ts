import { UsageRpcs } from "@loft/domain/UsageRpcs";
import * as Effect from "effect/Effect";

import { Usages } from "./Usages.ts";

export const usageRpcs = UsageRpcs.toLayer(
  Effect.gen(function* () {
    const usages = yield* Usages;
    return UsageRpcs.of({
      "usage.thread": ({ threadId }) => usages.thread(threadId),
    });
  }),
);

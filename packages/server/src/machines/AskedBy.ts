import * as Context from "effect/Context";

import type { MarkedPlace } from "../history/MarkStore.ts";

/** The call of an agent that something is done for. None where a person asks, or Loft by itself. */
export const AskedBy = Context.Reference<MarkedPlace | undefined>("@loft/server/machines/AskedBy", {
  defaultValue: () => undefined,
});

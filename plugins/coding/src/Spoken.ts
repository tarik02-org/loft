import { ThreadId } from "@loft/domain/Thread";
import * as Schema from "effect/Schema";

import { ItemRef } from "./contract/Forge.ts";

/** That a thread spoke of something, or touched it with a tool. */
export const Speaking = Schema.Struct({
  threadId: ThreadId,
  /** The last time, in milliseconds since the epoch. */
  at: Schema.Finite,
});
export type Speaking = typeof Speaking.Type;

export const SpokenItem = Schema.Struct({ ...Speaking.fields, ref: ItemRef });
export type SpokenItem = typeof SpokenItem.Type;

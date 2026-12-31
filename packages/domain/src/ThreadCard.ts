import * as Schema from "effect/Schema";

import { ToolCall } from "./Thread.ts";
import { ThreadUsage } from "./Usage.ts";

/** What one sees of a thread without going there, beside what lists say of it: of what goes on in it, only the end. */
export const ThreadCard = Schema.Struct({
  /** The beginning of what its agent said last, or why it failed; `null` as long as it has said nothing. */
  said: Schema.NullOr(
    Schema.Struct({
      text: Schema.String,
      isError: Schema.Boolean,
      /** Some of it is for a chat. */
      isSentOut: Schema.Boolean,
    }),
  ),
  /** Since when it works; `null` while it rests. */
  worksSince: Schema.NullOr(Schema.Finite),
  /** What its agent has called last while it works, the last one last. */
  calls: Schema.Array(Schema.Struct({ call: ToolCall, isDone: Schema.Boolean })),
  usage: ThreadUsage,
});
export type ThreadCard = typeof ThreadCard.Type;

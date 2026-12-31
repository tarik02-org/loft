import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { NotFound } from "./error.ts";
import { MAX_SAVED, PageId, SaveViewValue, ViewNews, ViewOwner, ViewsSaved } from "./View.ts";

const one = { owner: ViewOwner, page: PageId };

/** What a person has open, folded, scrolled to and half written. */
export class ViewRpcs extends RpcGroup.make(
  /** All of it, then what other pages change. */
  Rpc.make("watch", { payload: one, success: ViewNews, error: NotFound, stream: true }),
  /**
   * Answers with what became otherwise than the page has it. Of a draft that was written elsewhere too, the page's own
   * stays where the person sees it, and with `isLast`, when they are leaving, the one that was stored.
   */
  Rpc.make("save", {
    payload: {
      ...one,
      values: Schema.Array(SaveViewValue).check(Schema.isMaxLength(MAX_SAVED)),
      isLast: Schema.optionalKey(Schema.Boolean),
    },
    success: ViewsSaved,
    error: NotFound,
  }),
).prefix("views.") {}

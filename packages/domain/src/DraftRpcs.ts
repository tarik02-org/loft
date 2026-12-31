import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { DraftNews, DraftsSaved, SaveDraftValues } from "./Draft.ts";
import { PageId } from "./View.ts";

/** What a person has begun and not sent or saved yet. Agents have no request for it. */
export class DraftRpcs extends RpcGroup.make(
  /** All drafts, then what other pages change. */
  Rpc.make("watch", { payload: { page: PageId }, success: DraftNews, stream: true }),
  /**
   * Answers with what became otherwise than the page has it. Of a draft that was written elsewhere too, both are kept:
   * the page's own stays where the person sees it, and with `isLast`, when they are leaving, the one that was stored.
   */
  Rpc.make("save", {
    payload: { page: PageId, values: SaveDraftValues, isLast: Schema.optionalKey(Schema.Boolean) },
    success: DraftsSaved,
  }),
).prefix("drafts.") {}
